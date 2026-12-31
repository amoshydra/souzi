import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * AI provider: settings, model listing, two-phase entry generation, validation.
 *
 * Entries are generated in two phases so the page becomes useful quickly:
 *   phase 1 (core)   — senses, each with its own examples
 *   phase 2 (extras) — collocations, synonyms, antonyms, phrases, family, tip
 *
 * The provider is OpenAI-compatible. Requests are phrased as the same task the
 * build pipeline uses, so tested providers produce renderable entries.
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

export type AiExample = { en: string; zh: string };
export type AiSense = { pos: string; zh: string; en: string; examples: AiExample[] };
export type AiPair = { en: string; zh: string };
export type AiWord = { word: string; note?: string };
export type AiFamily = { word: string; pos?: string; zh?: string };

export type AiDirection = "en" | "zh";

export type AiEntry = {
  kind: string;
  headword: string;
  pinyin?: string;
  senses: AiSense[];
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

export type AiMeta = {
  ms: number;
  model: string;
  variant: string;
  phase: "core" | "extras" | "full";
  promptTokens?: number;
  completionTokens?: number;
};

export type AiEntryResult = {
  entry: AiEntry;
  meta: AiMeta;
};

const STORAGE_KEY = "souzi-ai-provider";
const CLEARTEXT_KEY = "souzi-allow-cleartext";
const HAN = /[\u3400-\u9fff]/;
const LATIN = /[A-Za-z]/;
const QUOTED = /[“"「『][^”"」』]*[”"」』]/;

const CORE_PROMPT = `You write the core of a learner entry for an English-Chinese dictionary.
Given a search term, return one JSON object and nothing else.

Shape:
{
  "kind": "word" | "phrase" | "acronym" | "brand" | "unknown",
  "headword": "normal spelling",
  "senses": [
    {"pos": "n.", "zh": "short Chinese gloss", "en": "short English gloss",
     "examples": [{"en": "sentence", "zh": "Chinese translation"}]}
  ],
  "confidence": 0.0,
  "caveat": {"en": "short English sentence", "zh": "一句简短的中文说明"}
}

Rules:
- 1 to 3 senses, most common first. A second sense needs a different part of
  speech or a clearly different meaning, never a usage remark.
- Give each sense its own 1 to 3 examples; 3 examples in total is enough.
- Examples are 6 to 14 words, everyday situations, and must use the term in the
  sense they belong to.
- The term must appear in every example.
- Chinese translations are fully Chinese; quoted English terms are allowed.
- If unsure, give the best guess, set confidence below 0.4 and explain the doubt
  in both caveat fields. Never return empty senses or examples.`;

const ZH_CORE_PROMPT = `You write the core of a learner entry for a Chinese-English dictionary.
Given a Chinese search term, return one JSON object and nothing else.

Shape:
{
  "kind": "word" | "phrase" | "unknown",
  "headword": "the term in Chinese",
  "pinyin": "pinyin with tone marks",
  "senses": [
    {"pos": "名", "zh": "Chinese definition in one short line",
     "en": "English equivalent",
     "examples": [{"zh": "Chinese sentence", "en": "English translation"}]}
  ],
  "confidence": 0.0,
  "caveat": {"en": "short English sentence", "zh": "一句简短的中文说明"}
}

Rules:
- 1 to 3 senses, most common first. A second sense needs a clearly different meaning.
- Give each sense 1 to 3 examples; 3 examples in total is enough.
- Chinese examples use simplified characters, 8 to 20 characters, everyday situations,
  and contain the search term. English translations are natural.
- The Chinese definition stays Chinese; the English side is a translation or equivalent.
- If unsure, give the best guess, set confidence below 0.4 and explain in both caveat fields.`;

const EXTRAS_PROMPT = `You add usage details to an existing English-Chinese learner entry.
Return one JSON object and nothing else.

Shape:
{
  "collocations": [{"en": "make a decision", "zh": "做决定"}],
  "synonyms": [{"word": "verdict", "note": "中文说明差别，如更正式"}],
  "antonyms": [{"word": "indecision", "note": "中文说明"}],
  "phrases": [{"en": "come to a decision", "zh": "作出决定"}],
  "family": [{"word": "decisive", "pos": "adj.", "zh": "果断的"}],
  "note": "one learner-facing tip in Chinese, or empty string"
}

Rules:
- 3 to 5 collocations, 3 to 5 synonyms, 1 to 3 antonyms, 2 to 4 phrases that
  contain the term, 1 to 4 family words.
- Every synonym, antonym and family word must be a real English word; explain
  the difference from the headword in its Chinese note.
- The term must appear in every phrase.
- Chinese text is fully Chinese; quoted English terms are allowed.`;

const ZH_EXTRAS_PROMPT = `You add usage details to an existing Chinese-English learner entry.
Return one JSON object and nothing else.

Shape:
{
  "collocations": [{"en": "搭配的词语", "zh": "常见搭配，如“打卡上班”"}],
  "synonyms": [{"word": "近义词（中文）", "note": "中文说明差别"}],
  "antonyms": [{"word": "反义词（中文）", "note": "中文说明"}],
  "phrases": [{"en": "短语或成语", "zh": "中文解释"}],
  "family": [{"word": "相关词（中文）", "pos": "", "zh": "中文解释"}],
  "note": "one learner-facing tip in Chinese, or empty string"
}

Rules:
- 3 to 5 collocations, 3 to 5 near-synonyms, 1 to 3 antonyms, 2 to 4 phrases or
  idioms that contain the term, 1 to 4 related words.
- Everything stays in Chinese except the English gloss fields, which hold the
  English meaning or translation of that item.`;

const MORE_PROMPT_EN = `You extend an existing English-Chinese learner entry.
Given a term, a sense and its existing examples, write NEW examples in different
everyday situations, without repeating the existing sentences.
Return one JSON object: {"examples":[{"en":"sentence","zh":"translation"}]}
Rules: 3 examples; each is 12 to 20 words long and longer than every existing
example; the term appears in each sentence, used in the given sense; Chinese is
fully Chinese (quoted English allowed).`;

const MORE_PROMPT_ZH = `You extend an existing Chinese-English learner entry.
Given a Chinese term, a sense and its existing examples, write NEW examples in
different everyday situations, without repeating the existing ones.
Return one JSON object: {"examples":[{"zh":"中文例句","en":"English translation"}]}
Rules: 3 examples; each is 16 to 30 characters long and longer than every
existing example; the term appears in each sentence, used in the given sense;
English translations natural.`;

type Attempt = { name: string; extra: Record<string, unknown> };

const ATTEMPTS: Attempt[] = [
  {
    name: "json+low-reasoning",
    extra: { response_format: { type: "json_object" }, reasoning_effort: "low" },
  },
  { name: "json", extra: { response_format: { type: "json_object" } } },
  { name: "plain", extra: {} },
];

const MAX_OUTPUT_TOKENS = 4096;

function isRetryableStatus(status: number): boolean {
  return status === 400 || status === 422 || status === 429 || status >= 500;
}

function retryDelay(attemptIndex: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 500 * (attemptIndex + 1)));
}

let cachedConfig: AiProviderConfig | null | undefined;
let hydrating: Promise<void> | null = null;

export function loadAllowCleartext(): boolean {
  try {
    return localStorage.getItem(CLEARTEXT_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveAllowCleartext(value: boolean): void {
  try {
    localStorage.setItem(CLEARTEXT_KEY, value ? "1" : "0");
  } catch {
    // storage unavailable
  }
}

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local")
  ) {
    return true;
  }
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const [first, second] = [Number(match[1]), Number(match[2])];
  return (
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

/**
 * Public providers must use HTTPS. Plain HTTP is limited to private network
 * addresses and requires the explicit setting, because the API key is sent in
 * the clear on that connection.
 */
export function assertEndpointAllowed(
  raw: string,
  allowCleartext: boolean,
): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("invalid-endpoint");
  }
  if (url.protocol === "https:") return;
  if (url.protocol !== "http:" || !isPrivateHost(url.hostname)) {
    throw new Error("insecure-endpoint");
  }
  if (!allowCleartext) throw new Error("cleartext-off");
}

export function normalizeAiTerm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function loadAiProvider(): AiProviderConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedConfig = null;
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<AiProviderConfig>;
    if (!parsed.baseUrl || !parsed.model) {
      cachedConfig = null;
      return null;
    }
    cachedConfig = {
      baseUrl: parsed.baseUrl,
      model: parsed.model,
      // Keep a key that was already hydrated from secure storage; the plain
      // localStorage copy is intentionally empty once the key is secured.
      apiKey: parsed.apiKey || cachedConfig?.apiKey || "",
    };
    return cachedConfig;
  } catch {
    cachedConfig = null;
    return null;
  }
}

/** Load the API key from secure storage once per session. */
export async function hydrateAiProvider(): Promise<void> {
  const config = loadAiProvider();
  if (!config) return;
  // A config with a key needs no hydration; one without must always retry,
  // otherwise a key saved after the first attempt would never be picked up.
  if (config.apiKey) return;
  if (hydrating) return hydrating;
  hydrating = (async () => {
    try {
      const { readSecret } = await import("./secure-store");
      const key = await readSecret("ai-api-key");
      const latest = loadAiProvider();
      if (key && latest) cachedConfig = { ...latest, apiKey: key };
    } catch {
      // Secure storage is optional; the localStorage copy is the fallback.
    } finally {
      hydrating = null;
    }
  })();
  return hydrating;
}

async function withKey(config: AiProviderConfig): Promise<AiProviderConfig> {
  assertEndpointAllowed(config.baseUrl, loadAllowCleartext());
  if (config.apiKey) return config;
  await hydrateAiProvider();
  const current = cachedConfig ?? loadAiProvider();
  if (!current?.apiKey) {
    throw new Error("missing-api-key");
  }
  return current;
}

export async function saveAiProvider(config: AiProviderConfig): Promise<void> {
  cachedConfig = config;
  // Never persist the key in plain localStorage when secure storage works.
  const { writeSecret } = await import("./secure-store");
  const stored = await writeSecret("ai-api-key", config.apiKey);
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ baseUrl: config.baseUrl, model: config.model, apiKey: stored ? "" : config.apiKey }),
  );
}

export function clearAiProvider(): void {
  cachedConfig = null;
  localStorage.removeItem(STORAGE_KEY);
  void import("./secure-store").then(({ deleteSecret }) => deleteSecret("ai-api-key"));
}

function requestHeaders(config: AiProviderConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "User-Agent": "souzi-app/0.3",
    "x-opencode-session": randomId(),
    Authorization: `Bearer ${config.apiKey}`,
  };
}

function randomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `souzi-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  }
}

export function isCorsFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|network error/i.test(message);
}

/** Prefer flash/fast models; keep the API's order for the rest. */
export function rankAiModels(models: string[]): string[] {
  const score = (model: string): number => {
    const value = model.toLowerCase();
    if (value.includes("deepseek") && value.includes("flash")) return 0;
    if (/(flash|fast|mini|turbo|lite|haiku)/.test(value)) return 1;
    if (/(pro|max|opus|sonnet|large|thinking|reason)/.test(value)) return 3;
    return 2;
  };
  return [...models].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

export async function fetchAiModels(config: AiProviderConfig): Promise<string[]> {
  assertEndpointAllowed(config.baseUrl, loadAllowCleartext());
  const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/models`, {
    headers: requestHeaders(config),
  });
  if (!response.ok) throw new Error(`models ${response.status}`);
  const payload = (await response.json()) as { data?: { id?: string }[] };
  return rankAiModels(
    (payload.data ?? []).map((model) => model.id ?? "").filter(Boolean),
  );
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("no JSON object");
  return JSON.parse(trimmed.slice(start, end + 1));
}

async function requestJson(
  initialConfig: AiProviderConfig,
  system: string,
  term: string,
  timeout: number,
  maxTokens: number,
): Promise<{ value: Record<string, unknown>; meta: Omit<AiMeta, "phase"> }> {
  const config = await withKey(initialConfig);
  let lastError: unknown = null;
  for (const [index, attempt] of ATTEMPTS.entries()) {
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
              { role: "system", content: system },
              { role: "user", content: `Term: ${term}` },
            ],
            temperature: 0.4,
            max_tokens: maxTokens,
            ...attempt.extra,
          }),
        },
      );
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 200);
        lastError = new Error(`${response.status} ${detail}`);
        if (isRetryableStatus(response.status)) {
          if (response.status === 429) await retryDelay(index);
          continue;
        }
        throw lastError;
      }
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = payload.choices?.[0]?.message?.content ?? "";
      let value: Record<string, unknown>;
      try {
        value = extractJson(content) as Record<string, unknown>;
      } catch (error) {
        lastError = error;
        continue;
      }
      return {
        value,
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
      if (isRetryableStatus(Number.parseInt(message, 10))) continue;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("request failed");
}

function partialSenses(text: string): AiSense[] {
  const key = text.indexOf('"senses"');
  if (key < 0) return [];
  const start = text.indexOf("[", key);
  if (start < 0) return [];
  const out: AiSense[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objectStart = -1;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      if (depth === 0) objectStart = index;
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0 && objectStart >= 0) {
        try {
          const sense = JSON.parse(text.slice(objectStart, index + 1)) as AiSense;
          if (sense && (sense.zh || sense.pos)) out.push(sense);
        } catch {
          // incomplete object
        }
        objectStart = -1;
      }
    } else if (char === "]" && depth === 0) {
      break;
    }
  }
  return out;
}

type LlmStreamPlugin = {
  stream(options: {
    id: string;
    url: string;
    headers: Record<string, string>;
    body: string;
  }): Promise<{ text: string }>;
  cancel(options: { id: string }): Promise<void>;
  addListener(
    eventName: "delta" | "done" | "error",
    listener: (event: { text?: string; message?: string }) => void,
  ): Promise<PluginListenerHandle>;
};

const LlmStream = registerPlugin<LlmStreamPlugin>("LlmStream");

async function requestJsonStreamNative(
  initialConfig: AiProviderConfig,
  system: string,
  prompt: string,
  maxTokens: number,
  onText?: (text: string) => void,
): Promise<{ value: Record<string, unknown>; meta: Omit<AiMeta, "phase"> }> {
  const config = await withKey(initialConfig);
  const id = randomId();
  const started = Date.now();
  const url = `${config.baseUrl.replace(/\/$/, "")}/chat/completions`;
  const body = JSON.stringify({
    model: config.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ],
    temperature: 0.4,
    max_tokens: maxTokens,
    stream: true,
    response_format: { type: "json_object" },
  });
  let accumulated = "";
  const handles: PluginListenerHandle[] = [];
  try {
    await Promise.all([
      LlmStream.addListener("delta", (event: { text?: string }) => {
        if (event.text) {
          accumulated = event.text;
          onText?.(accumulated);
        }
      }).then((handle) => handles.push(handle)),
      LlmStream.addListener("done", (event: { text?: string }) => {
        if (event.text) accumulated = event.text;
      }).then((handle) => handles.push(handle)),
      LlmStream.addListener("error", () => {
        // rejection comes from the stream() promise
      }).then((handle) => handles.push(handle)),
    ]);
    const result = await LlmStream.stream({
      id,
      url,
      headers: requestHeaders(config),
      body,
    });
    if (result?.text) accumulated = result.text;
    return {
      value: extractJson(accumulated) as Record<string, unknown>,
      meta: {
        ms: Date.now() - started,
        model: config.model,
        variant: "stream-native",
        completionTokens: Math.round(accumulated.length / 4),
      },
    };
  } finally {
    for (const handle of handles) void handle.remove();
  }
}

async function requestJsonStream(
  initialConfig: AiProviderConfig,
  system: string,
  prompt: string,
  timeout: number,
  maxTokens: number,
  onText?: (text: string) => void,
): Promise<{ value: Record<string, unknown>; meta: Omit<AiMeta, "phase"> }> {
  const config = await withKey(initialConfig);
  if (Capacitor.isNativePlatform()) {
    const native = await requestJsonStreamNative(config, system, prompt, maxTokens, onText);
    return native;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const started = Date.now();
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: requestHeaders(config),
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        temperature: 0.4,
        max_tokens: maxTokens,
        stream: true,
        response_format: { type: "json_object" },
      }),
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${(await response.text()).slice(0, 120)}`);
    }
    const type = response.headers.get("content-type") ?? "";
    let text = "";
    if (!response.body || !type.includes("event-stream")) {
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      text = payload.choices?.[0]?.message?.content ?? "";
      onText?.(text);
      return {
        value: extractJson(text) as Record<string, unknown>,
        meta: {
          ms: Date.now() - started,
          model: config.model,
          variant: "stream-fallback",
          promptTokens: payload.usage?.prompt_tokens,
          completionTokens: payload.usage?.completion_tokens,
        },
      };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of chunk.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const event = JSON.parse(data) as {
              choices?: { delta?: { content?: string } }[];
            };
            const delta = event.choices?.[0]?.delta?.content;
            if (delta) {
              text += delta;
              onText?.(text);
            }
          } catch {
            // keep-alive or partial event
          }
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
    return {
      value: extractJson(text) as Record<string, unknown>,
      meta: {
        ms: Date.now() - started,
        model: config.model,
        variant: "stream",
        completionTokens: Math.round(text.length / 4),
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

function emptyExtras(): Pick<AiEntry, "collocations" | "synonyms" | "antonyms" | "phrases" | "family" | "note"> {
  return { collocations: [], synonyms: [], antonyms: [], phrases: [], family: [], note: "" };
}

function buildCoreEntry(value: Record<string, unknown>, term: string): AiEntry {
  return {
    kind: String(value.kind ?? "word"),
    headword: String(value.headword ?? term),
    pinyin: value.pinyin ? String(value.pinyin) : undefined,
    senses: (value.senses as AiSense[]) ?? [],
    ...emptyExtras(),
    confidence: Number(value.confidence ?? 0),
    caveat: (value.caveat as AiEntry["caveat"]) ?? { en: "", zh: "" },
  };
}

export function partialAiEntry(term: string, senses: AiSense[]): AiEntry {
  return {
    kind: "word",
    headword: term,
    senses,
    ...emptyExtras(),
    confidence: 0.9,
    caveat: { en: "", zh: "" },
  };
}

export async function requestAiCoreStream(
  config: AiProviderConfig,
  term: string,
  direction: AiDirection,
  onSenses: (senses: AiSense[]) => void,
  timeout = 60000,
): Promise<AiEntryResult> {
  const system = direction === "zh" ? ZH_CORE_PROMPT : CORE_PROMPT;
  try {
    const { value, meta } = await requestJsonStream(
      config,
      system,
      `Term: ${term}`,
      timeout,
      MAX_OUTPUT_TOKENS,
      (text) => {
        const senses = partialSenses(text);
        if (senses.length) onSenses(senses);
      },
    );
    return { entry: buildCoreEntry(value, term), meta: { ...meta, phase: "core" } };
  } catch {
    return requestAiCore(config, term, direction, timeout);
  }
}

export async function requestAiCore(
  config: AiProviderConfig,
  term: string,
  direction: AiDirection = "en",
  timeout = 60000,
): Promise<AiEntryResult> {
  const { value, meta } = await requestJson(
    config,
    direction === "zh" ? ZH_CORE_PROMPT : CORE_PROMPT,
    term,
    timeout,
    MAX_OUTPUT_TOKENS,
  );
  return { entry: buildCoreEntry(value, term), meta: { ...meta, phase: "core" } };
}

export async function requestAiExtras(
  config: AiProviderConfig,
  term: string,
  direction: AiDirection = "en",
  timeout = 60000,
): Promise<{ entry: Partial<AiEntry>; meta: AiMeta }> {
  const { value, meta } = await requestJson(
    config,
    direction === "zh" ? ZH_EXTRAS_PROMPT : EXTRAS_PROMPT,
    term,
    timeout,
    MAX_OUTPUT_TOKENS,
  );
  return {
    entry: {
      collocations: (value.collocations as AiPair[]) ?? [],
      synonyms: (value.synonyms as AiWord[]) ?? [],
      antonyms: (value.antonyms as AiWord[]) ?? [],
      phrases: (value.phrases as AiPair[]) ?? [],
      family: (value.family as AiFamily[]) ?? [],
      note: String(value.note ?? ""),
    },
    meta: { ...meta, phase: "extras" },
  };
}

export async function requestMoreExamples(
  config: AiProviderConfig,
  term: string,
  direction: AiDirection,
  sense: { pos?: string; zh?: string; en?: string },
  existing: string[],
  timeout = 90000,
): Promise<{ examples: AiExample[]; meta: AiMeta }> {
  const prompt = [
    `Term: ${term}`,
    `Sense: ${sense.zh ?? ""} (${sense.en ?? ""})`,
    "Existing examples:",
    ...existing.slice(0, 8).map((text) => `- ${text}`),
  ].join("\n");
  const { value, meta } = await requestJson(
    config,
    direction === "zh" ? MORE_PROMPT_ZH : MORE_PROMPT_EN,
    prompt,
    timeout,
    MAX_OUTPUT_TOKENS,
  );
  const examples = ((value.examples as AiExample[]) ?? []).filter(
    (example) => example?.en && example?.zh,
  );
  return { examples, meta: { ...meta, phase: "extras" } };
}

export function flattenExamples(entry: AiEntry): AiExample[] {
  const seen = new Set<string>();
  const out: AiExample[] = [];
  for (const sense of entry.senses ?? []) {
    for (const example of sense.examples ?? []) {
      const key = example.en.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(example);
    }
  }
  return out;
}

export function validateAiEntry(
  term: string,
  entry: AiEntry,
  direction: AiDirection = "en",
): AiValidation {
  const issues: AiIssue[] = [];
  const fail = (code: string, detail: string, severity?: "warning") =>
    issues.push({ code, detail, severity });
  const pass = (code: string, detail: string) => issues.push({ code, detail, ok: true });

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

  let exampleCount = 0;
  senses.forEach((sense, index) => {
    if (!sense.pos || !sense.zh || !sense.en) {
      fail("sense-fields", `sense ${index + 1} is missing pos/zh/en`);
      return;
    }
    if (!HAN.test(sense.zh)) {
      fail("sense-chinese", `sense ${index + 1} has no Chinese`);
    }
    const examples = sense.examples ?? [];
    if (examples.length < 1 || examples.length > 3) {
      fail("sense-examples", `sense ${index + 1} has ${examples.length} examples, expected 1-3`);
    }
    for (const example of examples) {
      exampleCount += 1;
      if (!example.en || !example.zh) {
        fail("example-fields", `sense ${index + 1} has an example without en/zh`);
        continue;
      }
      const source = direction === "zh" ? example.zh : example.en;
      if (!source.toLowerCase().includes(target.split(" ").at(-1) ?? target)) {
        fail("example-term", `an example for sense ${index + 1} does not use “${term}”`);
      }
      if (!HAN.test(example.zh)) {
        fail("example-chinese", `an example for sense ${index + 1} has no Chinese`);
      } else if (direction === "en" && LATIN.test(example.zh.replace(QUOTED, ""))) {
        fail("example-latin", `an example for sense ${index + 1} has unquoted English in Chinese`);
      }
    }
  });
  if (exampleCount >= 3) {
    pass("examples", `${exampleCount} examples across senses`);
  } else {
    fail("examples", `${exampleCount} examples, expected at least 3`);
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
  return { pass: errors.length === 0, issues, errorCount: errors.length, warningCount: warnings.length };
}

export function validateAiExtras(entry: AiEntry): AiValidation {
  const issues: AiIssue[] = [];
  const fail = (code: string, detail: string) => issues.push({ code, detail });
  const pass = (code: string, detail: string) => issues.push({ code, detail, ok: true });

  const count = (field: string, low: number, high: number, length: number) => {
    if (length < low || length > high) fail(field, `${length} ${field}, expected ${low}-${high}`);
    else pass(field, `${length} ${field}`);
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

  const errors = issues.filter((issue) => !issue.ok);
  return { pass: errors.length === 0, issues, errorCount: errors.length, warningCount: 0 };
}

export async function testAiProvider(
  config: AiProviderConfig,
  term = "serendipity",
  direction: AiDirection = "en",
): Promise<{ core: AiEntryResult; extras: AiEntryResult; validation: AiValidation }> {
  const core = await requestAiCore(config, term, direction);
  const extras = await requestAiExtras(config, term, direction).then((result) => ({
    entry: { ...core.entry, ...result.entry },
    meta: result.meta,
  }));
  return {
    core,
    extras,
    validation: validateAiEntry(term, core.entry, direction),
  };
}
