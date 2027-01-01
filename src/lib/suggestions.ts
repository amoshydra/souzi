import { lemmaCandidates } from "./lemma";

const HAN = /[\u3400-\u9fff]/;
const TYPO_QUERY = /^[a-z]{4,}$/;
const LETTERS = "abcdefghijklmnopqrstuvwxyz";

type SuggestionPayload = {
  version?: number;
  words?: unknown;
  chinese?: unknown;
  examples?: unknown;
};

export type SuggestionIndex = {
  words: string[];
  wordOrder: Map<string, number>;
  chinese: string[];
  examples: string[];
};

let indexPromise: Promise<SuggestionIndex> | null = null;

function normalizeEnglish(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ");
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
}

export function loadSuggestionIndex(): Promise<SuggestionIndex> {
  if (!indexPromise) {
    indexPromise = (async () => {
      const response = await fetch(
        `${import.meta.env.BASE_URL}data/suggestions.json`,
      );
      if (!response.ok) throw new Error(`suggestions HTTP ${response.status}`);
      const payload = (await response.json()) as SuggestionPayload;
      if (!payload || !Array.isArray(payload.words)) {
        throw new Error("suggestions are malformed");
      }
      const words = stringList(payload.words);
      const wordOrder = new Map<string, number>();
      words.forEach((word, index) => {
        if (!wordOrder.has(word)) wordOrder.set(word, index);
      });
      return {
        words,
        wordOrder,
        chinese: stringList(payload.chinese),
        examples: stringList(payload.examples).slice(0, 4),
      };
    })().catch((error: unknown) => {
      indexPromise = null;
      throw error;
    });
  }
  return indexPromise;
}

/** Prefix suggestions for English or Chinese input, most common first. */
export function suggestTerms(
  index: SuggestionIndex,
  rawQuery: string,
  limit = 6,
): string[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];
  if (HAN.test(trimmed)) {
    const out: string[] = [];
    for (const word of index.chinese) {
      if (word === trimmed) continue;
      if (word.startsWith(trimmed)) out.push(word);
      if (out.length >= limit) break;
    }
    return out;
  }
  const query = normalizeEnglish(trimmed);
  if (!query) return [];
  const out: string[] = [];
  for (const word of index.words) {
    if (word === query) continue;
    if (word.startsWith(query)) out.push(word);
    if (out.length >= limit) break;
  }
  return out;
}

function typoCandidates(rawQuery: string): string[] {
  const query = normalizeEnglish(rawQuery);
  if (!TYPO_QUERY.test(query)) return [];
  const out = new Set<string>();
  const add = (candidate: string) => {
    if (candidate !== query && candidate.length > 1) out.add(candidate);
  };
  for (let position = 0; position < query.length; position += 1) {
    add(query.slice(0, position) + query.slice(position + 1));
    if (position < query.length - 1) {
      add(
        query.slice(0, position) +
          query[position + 1] +
          query[position] +
          query.slice(position + 2),
      );
    }
    for (const letter of LETTERS) {
      add(
        query.slice(0, position) +
          letter +
          query.slice(position + 1),
      );
      add(
        query.slice(0, position) +
          letter +
          query.slice(position),
      );
    }
  }
  return [...out];
}

/** "Did you mean" choices for misspelled English words. */
export function suggestSpellings(
  index: SuggestionIndex,
  rawQuery: string,
  limit = 3,
): string[] {
  const query = normalizeEnglish(rawQuery);
  if (!TYPO_QUERY.test(query)) return [];
  const matches = typoCandidates(query).filter((word) =>
    index.wordOrder.has(word),
  );
  const commonPrefix = (word: string) => {
    let length = 0;
    while (
      length < word.length &&
      length < query.length &&
      word[length] === query[length]
    ) {
      length += 1;
    }
    return length;
  };
  return matches
    .sort((a, b) => {
      const orderA = index.wordOrder.get(a) ?? 1e9;
      const orderB = index.wordOrder.get(b) ?? 1e9;
      return (
        commonPrefix(b) - commonPrefix(a) ||
        orderA - orderB ||
        Math.abs(a.length - query.length) -
          Math.abs(b.length - query.length) ||
        a.localeCompare(b)
      );
    })
    .slice(0, limit);
}

/** Resolve simple inflections before asking the model, when a base exists. */
export function resolveLookupSuggestion(
  index: SuggestionIndex | null,
  term: string,
): string {
  const trimmed = term.trim();
  if (!index || !trimmed || HAN.test(trimmed)) return trimmed;
  const normalized = normalizeEnglish(trimmed);
  for (const candidate of lemmaCandidates(normalized)) {
    if (index.wordOrder.has(candidate)) return candidate;
  }
  return trimmed;
}
