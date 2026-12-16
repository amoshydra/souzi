import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { DB_VERSION } from "./db-version";
import type {
  DictionaryMeta,
  EnglishCoreMeta,
  EnglishEntry,
  EnglishHistoryWord,
  EnglishSavedWord,
  EnglishSearchIndex,
  Entry,
  ExamplePack,
  HistoryWord,
  RelatedPack,
  SearchIndex,
  UserWord,
} from "../types";
import { buildIndex } from "./indexer";
import { STARTER_ENTRIES } from "./starter";

const ENTRY_CHUNK_SIZE = 2000;

interface SouziDB extends DBSchema {
  entries: {
    key: number;
    value: Entry[];
  };
  index: {
    key: string;
    value: { name: string; data: unknown };
  };
  meta: {
    key: string;
    value: { key: string; value: unknown };
  };
  favorites: {
    key: string;
    value: UserWord;
  };
  history: {
    key: string;
    value: HistoryWord;
  };
  englishEntries: {
    key: number;
    value: EnglishEntry[];
  };
  englishIndex: {
    key: string;
    value: { name: string; data: unknown };
  };
  englishFavorites: {
    key: string;
    value: EnglishSavedWord;
  };
  englishHistory: {
    key: string;
    value: EnglishHistoryWord;
  };
  examplePacks: {
    key: string;
    value: ExamplePack;
  };
  relatedPacks: {
    key: string;
    value: RelatedPack;
  };
  aiEntries: {
    key: string;
    value: { term: string; entry: unknown; meta: unknown; savedAt: number };
  };
  aiReports: {
    key: string;
    value: {
      id: string;
      term: string;
      reason: string;
      entry: unknown;
      model: string;
      savedAt: number;
    };
  };
  exampleIndex: {
    key: string;
    value: { word: string; items: { en: string; zh: string; source: string }[] };
  };
  aiFavorites: {
    key: string;
    value: {
      term: string;
      direction: "en" | "zh";
      headword: string;
      pinyin?: string;
      phonetic?: string;
      gloss?: string;
      savedAt: number;
    };
  };
  aiHistory: {
    key: string;
    value: { term: string; direction: "en" | "zh"; headword: string; viewedAt: number };
  };
  recentLookups: {
    key: string;
    value: {
      term: string;
      direction: "en" | "zh";
      headword: string;
      pinyin?: string;
      phonetic?: string;
      gloss?: string;
      localId?: number;
      viewedAt: number;
    };
  };
}

const DB_NAME = "souzi";

let dbPromise: Promise<IDBPDatabase<SouziDB>> | null = null;
let cachedIndex: SearchIndex | null = null;
let cachedEnglishIndex: EnglishSearchIndex | null = null;
const chunkCache = new Map<number, Entry[]>();
const englishChunkCache = new Map<number, EnglishEntry[]>();

export function getDB(): Promise<IDBPDatabase<SouziDB>> {
  if (!dbPromise) {
    dbPromise = openDB<SouziDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 2) {
          if (db.objectStoreNames.contains("entries")) {
            db.deleteObjectStore("entries");
          }
          db.createObjectStore("entries");
        }
        if (!db.objectStoreNames.contains("index")) {
          db.createObjectStore("index", { keyPath: "name" });
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("favorites")) {
          db.createObjectStore("favorites", { keyPath: "simp" });
        }
        if (!db.objectStoreNames.contains("history")) {
          db.createObjectStore("history", { keyPath: "simp" });
        }
        if (!db.objectStoreNames.contains("englishEntries")) {
          db.createObjectStore("englishEntries");
        }
        if (!db.objectStoreNames.contains("englishIndex")) {
          db.createObjectStore("englishIndex", { keyPath: "name" });
        }
        if (!db.objectStoreNames.contains("englishFavorites")) {
          db.createObjectStore("englishFavorites", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("englishHistory")) {
          db.createObjectStore("englishHistory", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("examplePacks")) {
          db.createObjectStore("examplePacks");
        }
        if (!db.objectStoreNames.contains("relatedPacks")) {
          db.createObjectStore("relatedPacks");
        }
        if (!db.objectStoreNames.contains("aiEntries")) {
          db.createObjectStore("aiEntries", { keyPath: "term" });
        }
        if (!db.objectStoreNames.contains("aiReports")) {
          db.createObjectStore("aiReports", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("exampleIndex")) {
          db.createObjectStore("exampleIndex", { keyPath: "word" });
        }
        if (!db.objectStoreNames.contains("aiFavorites")) {
          db.createObjectStore("aiFavorites", { keyPath: "term" });
        }
        if (!db.objectStoreNames.contains("aiHistory")) {
          db.createObjectStore("aiHistory", { keyPath: "term" });
        }
        if (!db.objectStoreNames.contains("recentLookups")) {
          db.createObjectStore("recentLookups", { keyPath: "term" });
        }
      },
    });
  }
  return dbPromise;
}

export async function getDictionaryMeta(): Promise<DictionaryMeta | undefined> {
  const db = await getDB();
  const record = await db.get("meta", "dictionary");
  return record?.value as DictionaryMeta | undefined;
}

export async function replaceDictionary(
  entries: Entry[],
  index: SearchIndex,
  meta: DictionaryMeta,
  onStoreProgress?: (current: number, total: number) => void,
): Promise<void> {
  const db = await getDB();

  await db.clear("entries");
  await db.clear("index");
  chunkCache.clear();
  cachedIndex = null;

  for (let i = 0; i < entries.length; i += ENTRY_CHUNK_SIZE) {
    const chunk = entries.slice(i, i + ENTRY_CHUNK_SIZE);
    await db.put("entries", chunk, Math.floor(i / ENTRY_CHUNK_SIZE));
    onStoreProgress?.(Math.min(i + ENTRY_CHUNK_SIZE, entries.length), entries.length);
  }

  const maps: Array<[string, Record<string, number[]>]> = [
    ["simp", index.simp],
    ["trad", index.trad],
    ["pinyin", index.pinyin],
    ["english", index.english],
    ["englishPrimary", index.englishPrimary],
    ["char", index.char],
  ];

  for (const [name, data] of maps) {
    await db.put("index", { name, data });
  }

  await db.put("meta", { key: "dictionary", value: meta });
}

export async function loadSearchIndex(): Promise<SearchIndex | null> {
  const db = await getDB();
  const records = await db.getAll("index");
  const byName = new Map(records.map((record) => [record.name, record.data]));

  const simp = byName.get("simp") as Record<string, number[]> | undefined;
  const trad = byName.get("trad") as Record<string, number[]> | undefined;
  const pinyin = byName.get("pinyin") as Record<string, number[]> | undefined;
  const english = byName.get("english") as Record<string, number[]> | undefined;
  const englishPrimary =
    (byName.get("englishPrimary") as Record<string, number[]> | undefined) ?? {};
  const char = byName.get("char") as Record<string, number[]> | undefined;

  if (!simp || !trad || !pinyin || !english || !char) return null;

  cachedIndex = {
    simp,
    trad,
    pinyin,
    english,
    englishPrimary,
    char,
    keys: {
      simp: Object.keys(simp).sort(),
      trad: Object.keys(trad).sort(),
      pinyin: Object.keys(pinyin).sort(),
      english: Object.keys(english).sort(),
      char: Object.keys(char).sort(),
    },
  };

  return cachedIndex;
}

export async function seedStarter(): Promise<DictionaryMeta> {
  const index = buildIndex(STARTER_ENTRIES);
  const meta: DictionaryMeta = {
    count: STARTER_ENTRIES.length,
    importedAt: new Date().toISOString(),
    source: "Starter set (original sample entries)",
    kind: "starter",
  };
  await replaceDictionary(STARTER_ENTRIES, index, meta);
  return meta;
}

export async function resetToStarter(): Promise<DictionaryMeta> {
  return seedStarter();
}

export async function getEntriesByIds(ids: number[]): Promise<Entry[]> {
  if (ids.length === 0) return [];

  const chunkIds = [
    ...new Set(ids.map((id) => Math.floor((id - 1) / ENTRY_CHUNK_SIZE))),
  ];
  const missing = chunkIds.filter((chunkId) => !chunkCache.has(chunkId));

  if (missing.length > 0) {
    const db = await getDB();
    const tx = db.transaction("entries", "readonly");
    const values = await Promise.all(
      missing.map((chunkId) => tx.store.get(chunkId)),
    );
    await tx.done;
    missing.forEach((chunkId, index) => {
      chunkCache.set(chunkId, values[index] ?? []);
    });
  }

  const byId = new Map<number, Entry>();
  for (const chunkId of chunkIds) {
    for (const entry of chunkCache.get(chunkId) ?? []) {
      byId.set(entry.id, entry);
    }
  }

  return ids
    .map((id) => byId.get(id))
    .filter((entry): entry is Entry => Boolean(entry));
}

async function entryIdForSimp(simp: string): Promise<number | undefined> {
  const index = cachedIndex ?? (await loadSearchIndex());
  return index?.simp[simp]?.[0];
}

async function entryIdForTrad(trad: string): Promise<number | undefined> {
  const index = cachedIndex ?? (await loadSearchIndex());
  return index?.trad[trad]?.[0];
}

export async function getEntryBySimp(simp: string): Promise<Entry | undefined> {
  const id = await entryIdForSimp(simp);
  if (!id) return undefined;
  const [entry] = await getEntriesByIds([id]);
  return entry;
}

export async function getEntryByTrad(trad: string): Promise<Entry | undefined> {
  const id = await entryIdForTrad(trad);
  if (!id) return undefined;
  const [entry] = await getEntriesByIds([id]);
  return entry;
}

export async function isFavorite(simp: string): Promise<boolean> {
  const db = await getDB();
  return Boolean(await db.get("favorites", simp));
}

export async function toggleFavorite(entry: Entry): Promise<boolean> {
  const db = await getDB();
  const existing = await db.get("favorites", entry.simp);
  if (existing) {
    await db.delete("favorites", entry.simp);
    return false;
  }

  await db.put("favorites", {
    simp: entry.simp,
    trad: entry.trad,
    pinyin: entry.pinyin,
    definitions: entry.definitions.slice(0, 6),
    savedAt: Date.now(),
  });
  return true;
}

export async function listFavorites(): Promise<UserWord[]> {
  const db = await getDB();
  const favorites = await db.getAll("favorites");
  return favorites.sort((a, b) => b.savedAt - a.savedAt);
}

export async function removeFavorite(simp: string): Promise<void> {
  const db = await getDB();
  await db.delete("favorites", simp);
}

export async function addHistory(entry: Entry): Promise<void> {
  const db = await getDB();
  await db.put("history", {
    simp: entry.simp,
    trad: entry.trad,
    pinyin: entry.pinyin,
    definitions: entry.definitions.slice(0, 6),
    savedAt: Date.now(),
    viewedAt: Date.now(),
  });

  const all = await db.getAll("history");
  if (all.length > 50) {
    const sorted = all.sort((a, b) => b.viewedAt - a.viewedAt);
    const tx = db.transaction("history", "readwrite");
    for (const old of sorted.slice(50)) tx.store.delete(old.simp);
    await tx.done;
  }
}

export async function listHistory(): Promise<HistoryWord[]> {
  const db = await getDB();
  const history = await db.getAll("history");
  return history.sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 20);
}

export async function clearHistory(): Promise<void> {
  const db = await getDB();
  await Promise.all([db.clear("history"), db.clear("englishHistory")]);
}

export async function installEnglishCore(
  entries: EnglishEntry[],
  index: EnglishSearchIndex,
  meta: EnglishCoreMeta,
): Promise<void> {
  const db = await getDB();

  await db.clear("englishEntries");
  await db.clear("englishIndex");
  englishChunkCache.clear();
  cachedEnglishIndex = null;

  for (let i = 0; i < entries.length; i += ENTRY_CHUNK_SIZE) {
    const chunk = entries.slice(i, i + ENTRY_CHUNK_SIZE);
    await db.put("englishEntries", chunk, Math.floor(i / ENTRY_CHUNK_SIZE));
  }

  await db.put("englishIndex", { name: "words", data: index.words });
  await db.put("englishIndex", { name: "variants", data: index.variants });
  await db.put("englishIndex", { name: "glosses", data: index.glosses });
  await db.put("meta", { key: "ecdict", value: meta });
}

export async function loadEnglishCore(): Promise<{
  index: EnglishSearchIndex;
  meta: EnglishCoreMeta;
} | null> {
  const db = await getDB();
  const [metaRecord, records] = await Promise.all([
    db.get("meta", "ecdict"),
    db.getAll("englishIndex"),
  ]);

  if (!metaRecord) return null;

  const byName = new Map(records.map((record) => [record.name, record.data]));
  const words = byName.get("words") as Record<string, number[]> | undefined;
  const variants =
    (byName.get("variants") as Record<string, number[]> | undefined) ?? {};
  const glosses =
    (byName.get("glosses") as Record<string, number[]> | undefined) ?? {};

  if (!words) return null;

  cachedEnglishIndex = {
    words,
    variants,
    glosses,
    keys: Object.keys(words).sort(),
  };

  return {
    index: cachedEnglishIndex,
    meta: metaRecord.value as EnglishCoreMeta,
  };
}

export async function getEnglishEntriesByIds(
  ids: number[],
): Promise<EnglishEntry[]> {
  if (ids.length === 0) return [];

  const chunkIds = [
    ...new Set(ids.map((id) => Math.floor((id - 1) / ENTRY_CHUNK_SIZE))),
  ];
  const missing = chunkIds.filter(
    (chunkId) => !englishChunkCache.has(chunkId),
  );

  if (missing.length > 0) {
    const db = await getDB();
    const tx = db.transaction("englishEntries", "readonly");
    const values = await Promise.all(
      missing.map((chunkId) => tx.store.get(chunkId)),
    );
    await tx.done;
    missing.forEach((chunkId, index) => {
      englishChunkCache.set(chunkId, values[index] ?? []);
    });
  }

  const byId = new Map<number, EnglishEntry>();
  for (const chunkId of chunkIds) {
    for (const entry of englishChunkCache.get(chunkId) ?? []) {
      byId.set(entry.id, entry);
    }
  }

  return ids
    .map((id) => byId.get(id))
    .filter((entry): entry is EnglishEntry => Boolean(entry));
}

export async function getEnglishEntryByWord(
  word: string,
): Promise<EnglishEntry | undefined> {
  const normalized = word.trim().toLowerCase();
  const index = cachedEnglishIndex ?? (await loadEnglishCore())?.index;
  const id = index?.words[normalized]?.[0];
  if (!id) return undefined;
  const [entry] = await getEnglishEntriesByIds([id]);
  return entry;
}

export async function toggleEnglishFavorite(
  entry: EnglishEntry,
): Promise<boolean> {
  const db = await getDB();
  const key = entry.word.toLowerCase();
  const existing = await db.get("englishFavorites", key);

  if (existing) {
    await db.delete("englishFavorites", key);
    return false;
  }

  await db.put("englishFavorites", {
    id: entry.id,
    key,
    word: entry.word,
    phonetic: entry.phonetic,
    translations: entry.translations.slice(0, 4),
    tags: entry.tags,
    savedAt: Date.now(),
  });
  return true;
}

export async function listEnglishFavorites(): Promise<EnglishSavedWord[]> {
  const db = await getDB();
  const favorites = await db.getAll("englishFavorites");
  return favorites.sort((a, b) => b.savedAt - a.savedAt);
}

export async function removeEnglishFavorite(key: string): Promise<void> {
  const db = await getDB();
  await db.delete("englishFavorites", key);
}

export async function addEnglishHistory(entry: EnglishEntry): Promise<void> {
  const db = await getDB();
  const now = Date.now();
  await db.put("englishHistory", {
    id: entry.id,
    key: entry.word.toLowerCase(),
    word: entry.word,
    phonetic: entry.phonetic,
    translations: entry.translations.slice(0, 4),
    tags: entry.tags,
    savedAt: now,
    viewedAt: now,
  });

  const all = await db.getAll("englishHistory");
  if (all.length > 50) {
    const sorted = all.sort((a, b) => b.viewedAt - a.viewedAt);
    const tx = db.transaction("englishHistory", "readwrite");
    for (const old of sorted.slice(50)) tx.store.delete(old.key);
    await tx.done;
  }
}

export async function listEnglishHistory(): Promise<EnglishHistoryWord[]> {
  const db = await getDB();
  const history = await db.getAll("englishHistory");
  return history.sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 20);
}

export async function getStorageEstimate(): Promise<{
  usage: number;
  quota: number;
} | null> {
  if (!navigator.storage?.estimate) return null;
  const estimate = await navigator.storage.estimate();
  return {
    usage: estimate.usage ?? 0,
    quota: estimate.quota ?? 0,
  };
}

export async function requestPersistence(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  return navigator.storage.persist();
}

export async function getInstalledExamplePack(): Promise<
  ExamplePack | undefined
> {
  const db = await getDB();
  return db.get("examplePacks", "en");
}

export async function putInstalledExamplePack(pack: ExamplePack): Promise<void> {
  const db = await getDB();
  await db.put("examplePacks", pack, "en");
}

export async function removeInstalledExamplePack(): Promise<void> {
  const db = await getDB();
  await db.delete("examplePacks", "en");
}

export async function getInstalledRelatedPack(): Promise<RelatedPack | undefined> {
  const db = await getDB();
  return db.get("relatedPacks", "en");
}

export async function putInstalledRelatedPack(pack: RelatedPack): Promise<void> {
  const db = await getDB();
  await db.put("relatedPacks", pack, "en");
}

export async function removeInstalledRelatedPack(): Promise<void> {
  const db = await getDB();
  await db.delete("relatedPacks", "en");
}

export type StoredAiEntry = {
  term: string;
  entry: unknown;
  meta: unknown;
  savedAt: number;
};

export async function getAiEntry(term: string): Promise<StoredAiEntry | undefined> {
  const db = await getDB();
  return db.get("aiEntries", term);
}

export async function putAiEntry(value: StoredAiEntry): Promise<void> {
  const db = await getDB();
  await db.put("aiEntries", value);
}

export type StoredAiReport = {
  id: string;
  term: string;
  reason: string;
  entry: unknown;
  model: string;
  savedAt: number;
};

export async function listAiEntries(): Promise<
  { term: string; entry: unknown; meta: unknown; savedAt: number }[]
> {
  const db = await getDB();
  return db.getAll("aiEntries");
}

export async function countAiEntries(): Promise<number> {
  const db = await getDB();
  return db.count("aiEntries");
}

export async function putAiReport(value: StoredAiReport): Promise<void> {
  const db = await getDB();
  await db.put("aiReports", value);
}

export async function listAiReports(): Promise<StoredAiReport[]> {
  const db = await getDB();
  return db.getAll("aiReports");
}

export async function deleteAiReport(id: string): Promise<void> {
  const db = await getDB();
  await db.delete("aiReports", id);
}

export type ReusedExample = { en: string; zh: string; source: string };

/**
 * Index every generated sentence by the words it contains, so a later lookup
 * of any of those words can reuse it without another model call.
 */
const INDEX_STOPWORDS = new Set(
  "the and for with from this that these those have has had was were are been being not but you your our their his her its they them we he she it i me my mine ours yours a an of to in on at by as is be do does did will would can could should may might must or if then than there here what which who whom when where why how all any both each few more most other some such only own same too very just also into over under again further once".split(
    " ",
  ),
);

export async function indexGeneratedExamples(
  source: string,
  examples: { en: string; zh: string }[],
  limitPerWord = 12,
): Promise<void> {
  if (!examples.length) return;
  const db = await getDB();
  const words = new Map<string, ReusedExample[]>();
  for (const example of examples) {
    const seen = new Set<string>();
    for (const raw of example.en.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []) {
      const word = raw.replace(/'s$/, "");
      if (word.length < 4 || INDEX_STOPWORDS.has(word) || seen.has(word)) continue;
      seen.add(word);
      const list = words.get(word) ?? [];
      list.push({ en: example.en, zh: example.zh, source });
      words.set(word, list);
    }
  }
  const tx = db.transaction("exampleIndex", "readwrite");
  for (const [word, items] of words) {
    const existing = (await tx.store.get(word))?.items ?? [];
    const seen = new Set(existing.map((item) => item.en));
    const merged = [...existing];
    for (const item of items) {
      if (seen.has(item.en)) continue;
      seen.add(item.en);
      merged.push(item);
    }
    await tx.store.put({ word, items: merged.slice(-limitPerWord) });
  }
  await tx.done;
}

export async function reuseExamples(
  word: string,
  exclude: string[],
  limit = 3,
): Promise<ReusedExample[]> {
  const db = await getDB();
  const record = await db.get("exampleIndex", word.toLowerCase());
  if (!record) return [];
  const seen = new Set(exclude.map((text) => text.trim().toLowerCase()));
  const out: ReusedExample[] = [];
  for (const item of record.items) {
    const key = item.en.trim().toLowerCase();
    if (seen.has(key) || item.source === word.toLowerCase()) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export type AiSavedTerm = {
  term: string;
  direction: "en" | "zh";
  headword: string;
  pinyin?: string;
  phonetic?: string;
  gloss?: string;
  savedAt: number;
};

export type AiRecentTerm = {
  term: string;
  direction: "en" | "zh";
  headword: string;
  viewedAt: number;
};

export async function isAiFavorite(term: string): Promise<boolean> {
  const db = await getDB();
  return Boolean(await db.get("aiFavorites", term));
}

export async function toggleAiFavorite(
  term: string,
  direction: "en" | "zh",
  headword: string,
  details: { pinyin?: string; phonetic?: string; gloss?: string } = {},
): Promise<boolean> {
  const db = await getDB();
  const existing = await db.get("aiFavorites", term);
  if (existing) {
    await db.delete("aiFavorites", term);
    return false;
  }
  await db.put("aiFavorites", {
    term,
    direction,
    headword,
    pinyin: details.pinyin,
    phonetic: details.phonetic,
    gloss: details.gloss,
    savedAt: Date.now(),
  });
  return true;
}

export async function listAiFavorites(): Promise<AiSavedTerm[]> {
  const db = await getDB();
  const items = await db.getAll("aiFavorites");
  return items.sort((a, b) => b.savedAt - a.savedAt);
}

export async function removeAiFavorite(term: string): Promise<void> {
  const db = await getDB();
  await db.delete("aiFavorites", term);
}

export async function addAiHistory(
  term: string,
  direction: "en" | "zh",
  headword: string,
): Promise<void> {
  const db = await getDB();
  await db.put("aiHistory", { term, direction, headword, viewedAt: Date.now() });
  const all = await db.getAll("aiHistory");
  if (all.length > 50) {
    for (const item of all.sort((a, b) => a.viewedAt - b.viewedAt).slice(0, all.length - 50)) {
      await db.delete("aiHistory", item.term);
    }
  }
}

export async function listAiHistory(): Promise<AiRecentTerm[]> {
  const db = await getDB();
  const items = await db.getAll("aiHistory");
  return items.sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 20);
}

export type RecentLookup = {
  term: string;
  direction: "en" | "zh";
  headword: string;
  pinyin?: string;
  phonetic?: string;
  gloss?: string;
  localId?: number;
  viewedAt: number;
};

export async function addRecentLookup(value: Omit<RecentLookup, "viewedAt">): Promise<void> {
  const db = await getDB();
  await db.put("recentLookups", { ...value, viewedAt: Date.now() });
  const all = await db.getAll("recentLookups");
  if (all.length > 40) {
    for (const item of all.sort((a, b) => a.viewedAt - b.viewedAt).slice(0, all.length - 40)) {
      await db.delete("recentLookups", item.term);
    }
  }
}

export async function listRecentLookups(): Promise<RecentLookup[]> {
  const db = await getDB();
  const items = await db.getAll("recentLookups");
  return items.sort((a, b) => b.viewedAt - a.viewedAt);
}

export async function clearRecentLookups(): Promise<void> {
  const db = await getDB();
  await db.clear("recentLookups");
}

/**
 * Remove a recent row from every store that can recreate it. The same entry
 * may be keyed by a different lookup term (for example an inflected query),
 * its headword, or its local entry id, so match all of those.
 */
export async function removeRecentEntry(entry: {
  term: string;
  headword: string;
  direction: "en" | "zh";
  localId?: number;
}): Promise<void> {
  const db = await getDB();
  const wanted = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    wanted.add(trimmed);
    wanted.add(trimmed.toLowerCase());
  };
  add(entry.term);
  add(entry.headword);
  const matches = (value: string | undefined) => {
    if (!value) return false;
    const trimmed = value.trim();
    return wanted.has(trimmed) || wanted.has(trimmed.toLowerCase());
  };
  const tx = db.transaction(
    ["recentLookups", "aiHistory", "history", "englishHistory"],
    "readwrite",
  );
  const lookups = await tx.objectStore("recentLookups").getAll();
  for (const item of lookups) {
    if (
      matches(item.term) ||
      (entry.direction === "en" &&
        entry.localId !== undefined &&
        item.localId === entry.localId) ||
      (item.direction === entry.direction && matches(item.headword))
    ) {
      await tx.objectStore("recentLookups").delete(item.term);
    }
  }
  const ai = await tx.objectStore("aiHistory").getAll();
  for (const item of ai) {
    if (
      matches(item.term) ||
      (item.direction === entry.direction && matches(item.headword))
    ) {
      await tx.objectStore("aiHistory").delete(item.term);
    }
  }
  if (entry.direction === "zh") {
    const zh = await tx.objectStore("history").getAll();
    for (const item of zh) {
      if (matches(item.simp)) await tx.objectStore("history").delete(item.simp);
    }
  } else {
    const en = await tx.objectStore("englishHistory").getAll();
    for (const item of en) {
      if (
        matches(item.key) ||
        matches(item.word) ||
        (entry.localId !== undefined && item.id === entry.localId)
      ) {
        await tx.objectStore("englishHistory").delete(item.key);
      }
    }
  }
  await tx.done;
}
