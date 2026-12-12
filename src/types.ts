import type { PosKey } from "./lib/english-senses";

export type EntrySource = "cedict" | "starter";

export type Theme = "system" | "light" | "dark";

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface Entry {
  id: number;
  simp: string;
  trad: string;
  pinyin: string;
  pinyinPlain: string;
  definitions: string[];
  classifiers: string[];
  source: EntrySource;
  hsk?: number;
  frequency?: number;
}

export interface ParsedEntry {
  simp: string;
  trad: string;
  pinyin: string;
  pinyinPlain: string;
  definitions: string[];
  classifiers: string[];
}

export interface EnglishEntry {
  id: number;
  word: string;
  phonetic: string;
  translations: string[];
  definitions: string[];
  pos: string;
  tags: string[];
  collins: number;
  oxford: number;
  bnc: number;
  frq: number;
  exchange: string;
  source: "ecdict";
}

export interface EnglishSearchIndex {
  words: Record<string, number[]>;
  variants: Record<string, number[]>;
  /** Chinese gloss -> English entry ids, for reverse lookup. */
  glosses: Record<string, number[]>;
  keys: string[];
}

export type EnglishCoreStatus = "idle" | "loading" | "ready" | "error";

export type EnglishMatchKind = "word" | "variant" | "lemma" | "gloss" | "prefix";

export interface EnglishSearchCandidate {
  id: number;
  match: EnglishMatchKind;
  rank: number;
}

export interface EnglishSavedWord {
  id: number;
  key: string;
  word: string;
  phonetic: string;
  translations: string[];
  tags: string[];
  savedAt: number;
}

export interface EnglishHistoryWord extends EnglishSavedWord {
  viewedAt: number;
}

export interface EnglishCoreMeta {
  count: number;
  installedAt: string;
  source: string;
  license: string;
  version: number;
}

export interface FullEnglishMeta {
  count: number;
  installedAt: string;
  size: number;
  version: string;
  schema: number;
  source?: string;
  license?: string;
  sourceCommit?: string;
}

export interface ExampleSentence {
  text: string;
  translation: string;
  source?: string;
  /** Confident POS for the target word, when the pack supplies one. */
  pos?: PosKey;
  /** The surface form in the sentence, e.g. "ran" for run. */
  form?: string;
  /** Character offsets of the target in `text`; -1 or absent if unknown. */
  start?: number;
  end?: number;
  /** Script of the Chinese side (text for zh entries, translation for en). */
  script?: "Hans" | "Hant";
  /** Tatoeba sentence id, for attribution and debugging. */
  sourceId?: number;
}

export interface ExamplePack {
  version: number;
  schema?: number;
  source: string;
  sourceUrl?: string;
  license: string;
  installedAt: string;
  entries: number;
  englishWords?: number;
  chineseWords?: number;
  bytes: number;
  sha256: string;
  examples: Record<string, ExampleSentence[]>;
}

export interface ExamplePackMeta {
  version: number;
  entries: number;
  bytes: number;
  sha256: string;
  source: string;
  license: string;
  installedAt: string;
}

export interface RelatedWordGroups {
  synonyms?: string[];
  antonyms?: string[];
  related?: string[];
}

export interface RelatedPack {
  version: number;
  source: string;
  sourceUrl?: string;
  license: string;
  installedAt: string;
  entries: number;
  bytes: number;
  sha256: string;
  relations: Record<string, RelatedWordGroups>;
}

export type RelatedPackMeta = ExamplePackMeta;

export interface DictionaryMeta {
  count: number;
  importedAt: string;
  source: string;
  kind: "cedict" | "starter";
}

export type MatchKind = "simp" | "trad" | "pinyin" | "english" | "contains";

export interface SearchCandidate {
  id: number;
  match: MatchKind;
  rank: number;
}

export interface SearchKeys {
  simp: string[];
  trad: string[];
  pinyin: string[];
  english: string[];
  char: string[];
}

export interface SearchIndex {
  simp: Record<string, number[]>;
  trad: Record<string, number[]>;
  pinyin: Record<string, number[]>;
  english: Record<string, number[]>;
  englishPrimary: Record<string, number[]>;
  char: Record<string, number[]>;
  keys: SearchKeys;
}

export interface UserWord {
  simp: string;
  trad: string;
  pinyin: string;
  definitions: string[];
  savedAt: number;
}

export interface HistoryWord extends UserWord {
  viewedAt: number;
}

export interface ImportProgress {
  phase: "read" | "decompress" | "parse" | "index" | "store" | "done";
  current: number;
  total: number;
}

export type ImportWorkerMessage =
  | { type: "progress"; progress: ImportProgress }
  | { type: "done"; count: number }
  | {
      type: "error";
      code: import("./i18n/errors").ErrorCode;
      params?: import("./i18n/errors").ErrorParams;
    };
