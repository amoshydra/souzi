/**
 * AI provider: settings, model listing, entry generation and validation.
 *
 * The provider is OpenAI-compatible. Every request is phrased as the same
 * "complete learner entry" task used by the build pipeline, so a model that
 * passes the connection test produces entries the app can render directly.
 */

export type AiProviderConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
};

export const AI_PROVIDER_PRESETS: { name: string; baseUrl: string }[] = [
  { name: "OpenCode Go", baseUrl: "https://opencode.ai/zen/go/v1" },
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { name: "Ollama (local)", baseUrl: "http://127.0.0.1:11434/v1" },
  { name: "LM Studio (local)", baseUrl: "http://127.0.0.1:1234/v1" },
  { name: "Custom", baseUrl: "" },
];

export type AiSense = { pos: string; zh: string; en: string };
export type AiExample = { en: string; zh: string };
export type AiPair = { en: string; zh: string };
export type AiWord = { word: string; note?: string };
export type AiFamily = { word: string; pos?: string; zh?: string };

export type AiEntry = {
  kind: string;
  headword: string;
  senses: AiSense[];
  examples: AiExample[];
  collocations: AiPair[];
  synonyms: AiWord[];
  antonyms: AiWord[];
  phrases: AiPair[];
  family: AiFamily[];
  note: string;
  confidence: number;
  caveat: { en: string; zh: string };
};

export type AiIssue = {
  code: string;
  detail: string;
  ok?: boolean;
  severity?: "warning";
};

export type AiValidation = {
  pass: boolean;
  issues: AiIssue[];
  errorCount: number;
  warningCount: number;
};

export type AiEntryResult = {
  entry: AiEntry;
  meta: {
    ms: number;
    model: string;
    variant: string;
    promptTokens?: number;
    completionTokens?: number;
  };
};

const STORAGE_KEY = "souzi-ai-provider";
const HAN = /[\u3400-\u9fff]/;
const LATIN = /[A-Za-z]/;
const QUOTED = /[“"「『][^”"」』]*[”"」』]/;

const SYSTEM = `You write a complete learner entry for an English-Chinese dictionary.
Given a search term, return one JSON object and nothing else.

Shape:
{
  "kind": "word" | "phrase" | "acronym" | "brand" | "unknown",
  "headword": "normal spelling",
  "senses": [{"pos": "n.", "zh": "short Chinese gloss", "en": "short English gloss"}],
  "examples": [{"en": "natural sentence", "zh": "Simplified Chinese translation"}],
  "collocations": [{"en": "make a decision", "zh": "做决定"}],
  "synonyms": [{"word": "verdict", "note": "中文说明差别，如更正式"}],
  "antonyms": [{"word": "indecision", "note": "中文说明"}],
  "phrases": [{"en": "come to a decision", "zh": "作出决定"}],
  "family": [{"word": "decisive", "pos": "adj.", "zh": "果断的"}],
  "note": "one learner-facing tip in Chinese, or empty string",
  "confidence": 0.0,
  "caveat": {"en": "short English sentence", "zh": "一句简短的中文说明"}
}

Rules:
- 1 to 3 senses, most common first. Only add a second sense for a different part of
  speech or a clearly different meaning, not a usage remark.
- 3 examples, 6 to 14 words, everyday situations, each a different context.
- 3 to 5 collocations, 3 to 5 synonyms, 1 to 3 antonyms, 2 to 4 phrases containing
  the term, 1 to 4 family words.
- Every synonym, antonym and family word must be a real English word; explain the
  difference from the headword in its Chinese note.
- The term must appear in every example and every phrase.
- Chinese text is fully Chinese; mention English terms in Chinese quotation marks.
- Never return empty senses or examples. If unsure, give the best guess, set
  confidence below 0.4, and explain the doubt in both caveat fields.`;

export function normalizeAiTerm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function loadAiProvider(): AiProviderConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AiProviderConfig>;
    if (!parsed.baseUrl || !parsed.model) return null;
    return {
      baseUrl: parsed.baseUrl,
      model: parsed.model,
      apiKey: parsed.apiKey ?? "",
    };
  } catch {
    return null;
  }
}

export function saveAiProvider(config: AiProviderConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export function clearAiProvider(): void {
  localStorage.removeItem(STORAGE_KEY);
}

function requestHeaders(config: AiProviderConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "User-Agent": "souzi-app/0.2",
    "x-opencode-session": crypto.randomUUID(),
    Authorization: `Bearer ${config.apiKey}`,
  };
}

export async function fetchAiModels(
  config: AiProviderConfig,
): Promise<string[]> {
  const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/models`, {
    headers: requestHeaders(config),
  });
  if (!response.ok) {
    throw new Error(`models ${response.status}`);
  }
  const payload = (await response.json()) as {
    data?: { id?: string }[];
  };
  return (payload.data ?? [])
    .map((model) => model.id ?? "")
    .filter(Boolean)
    .sort();
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("no JSON object");
  return JSON.parse(trimmed.slice(start, end + 1));
}

type Attempt = { name: string; extra: Record<string, unknown> };

const ATTEMPTS: Attempt[] = [
  {
    name: "json+reasoning",
    extra: { response_format: { type: "json_object" }, reasoning_effort: "off" },
  },
  { name: "json", extra: { response_format: { type: "json_object" } } },
  { name: "plain", extra: {} },
];

export function isCorsFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|network error/i.test(message);
}

export async function requestAiEntry(
  config: AiProviderConfig,
  term: string,
  timeout = 90000,
): Promise<AiEntryResult> {
  let lastError: unknown = null;
  for (const attempt of ATTEMPTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    const started = Date.now();
    try {
      const response = await fetch(
        `${config.baseUrl.replace(/\/$/, "")}/chat/completions`,
        {
          method: "POST",
          headers: requestHeaders(config),
          signal: controller.signal,
          body: JSON.stringify({
            model: config.model,
            messages: [
              { role: "system", content: SYSTEM },
              { role: "user", content: `Term: ${term}` },
            ],
            temperature: 0.4,
            max_tokens: 900,
            ...attempt.extra,
          }),
        },
      );
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 200);
        lastError = new Error(`${response.status} ${detail}`);
        if (response.status === 400 || response.status === 422) continue;
        throw lastError;
      }
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = payload.choices?.[0]?.message?.content ?? "";
      const entry = extractJson(content) as AiEntry;
      return {
        entry,
        meta: {
          ms: Date.now() - started,
          model: config.model,
          variant: attempt.name,
          promptTokens: payload.usage?.prompt_tokens,
          completionTokens: payload.usage?.completion_tokens,
        },
      };
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith("400") || message.startsWith("422")) continue;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("request failed");
}

export function validateAiEntry(term: string, entry: AiEntry): AiValidation {
  const issues: AiIssue[] = [];
  const fail = (code: string, detail: string, severity?: "warning") =>
    issues.push({ code, detail, severity });
  const pass = (code: string, detail: string) =>
    issues.push({ code, detail, ok: true });

  if (!entry || typeof entry !== "object") {
    return {
      pass: false,
      issues: [{ code: "not-object", detail: "response is not an object" }],
      errorCount: 1,
      warningCount: 0,
    };
  }

  const head = String(entry.headword ?? "").toLowerCase();
  const target = term.toLowerCase();
  if (head.includes(target) || target.includes(head)) {
    pass("headword", `headword “${head}” matches the term`);
  } else {
    fail("headword", `headword “${head}” does not match “${term}”`);
  }

  const senses = entry.senses ?? [];
  if (senses.length >= 1 && senses.length <= 3) {
    pass("senses", `${senses.length} sense(s)`);
  } else {
    fail("senses", `${senses.length} senses, expected 1-3`);
  }
  senses.forEach((sense, index) => {
    if (!sense.pos || !sense.zh || !sense.en) {
      fail("sense-fields", `sense ${index + 1} is missing pos/zh/en`);
    } else if (!HAN.test(sense.zh)) {
      fail("sense-chinese", `sense ${index + 1} has no Chinese`);
    }
  });

  const examples = entry.examples ?? [];
  if (examples.length >= 3 && examples.length <= 5) {
    pass("examples", `${examples.length} examples`);
  } else {
    fail("examples", `${examples.length} examples, expected 3-5`);
  }
  examples.forEach((example, index) => {
    if (!example.en || !example.zh) {
      fail("example-fields", `example ${index + 1} is missing en/zh`);
      return;
    }
    if (!example.en.toLowerCase().includes(target.split(" ").at(-1) ?? target)) {
      fail("example-term", `example ${index + 1} does not use “${term}”`);
    }
    if (!HAN.test(example.zh)) {
      fail("example-chinese", `example ${index + 1} has no Chinese`);
    } else if (LATIN.test(example.zh.replace(QUOTED, ""))) {
      fail("example-latin", `example ${index + 1} has unquoted English in Chinese`);
    }
  });

  const count = (field: string, low: number, high: number, length: number) => {
    if (length < low || length > high) {
      fail(field, `${length} ${field}, expected ${low}-${high}`);
    } else {
      pass(field, `${length} ${field}`);
    }
  };
  count("collocations", 2, 6, entry.collocations?.length ?? 0);
  count("phrases", 1, 5, entry.phrases?.length ?? 0);
  count("synonyms", 1, 6, entry.synonyms?.length ?? 0);
  count("antonyms", 0, 4, entry.antonyms?.length ?? 0);
  count("family", 0, 5, entry.family?.length ?? 0);

  for (const group of [entry.synonyms, entry.antonyms, entry.family]) {
    for (const item of group ?? []) {
      if (!item.word) fail("word-item", "word group entry without a word");
    }
  }

  if (
    typeof entry.confidence === "number" &&
    entry.confidence >= 0 &&
    entry.confidence <= 1
  ) {
    pass("confidence", `confidence ${entry.confidence.toFixed(2)}`);
  } else {
    fail("confidence", "confidence missing or out of range");
  }

  if (
    entry.caveat &&
    typeof entry.caveat.en === "string" &&
    typeof entry.caveat.zh === "string"
  ) {
    pass("caveat", "bilingual caveat present");
  } else {
    fail("caveat", "caveat must have en and zh");
  }

  if ((entry.confidence ?? 0) < 0.4) {
    fail("low-confidence", "model is unsure about this term", "warning");
  }

  const errors = issues.filter((issue) => !issue.ok && issue.severity !== "warning");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  return {
    pass: errors.length === 0,
    issues,
    errorCount: errors.length,
    warningCount: warnings.length,
  };
}

export async function testAiProvider(
  config: AiProviderConfig,
  term = "serendipity",
): Promise<{ result: AiEntryResult; validation: AiValidation }> {
  const result = await requestAiEntry(config, term);
  return { result, validation: validateAiEntry(term, result.entry) };
}
