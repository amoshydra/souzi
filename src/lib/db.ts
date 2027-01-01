import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { DB_VERSION } from "./db-version";

export type StoredAiEntry = {
  term: string;
  entry: unknown;
  meta: unknown;
  savedAt: number;
};

export type StoredAiReport = {
  id: string;
  term: string;
  reason: string;
  entry: unknown;
  model: string;
  savedAt: number;
};

export type ReusedExample = { en: string; zh: string; source: string };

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

type LegacyZhFavorite = {
  simp: string;
  pinyin: string;
  definitions: string[];
  savedAt: number;
};

type LegacyEnFavorite = {
  id: number;
  key: string;
  word: string;
  phonetic: string;
  translations: string[];
  savedAt: number;
};

interface SouziDB extends DBSchema {
  /** Legacy offline-dictionary stores remain declared so existing installs keep
   * opening at the same IndexedDB version and rollback stays non-destructive. */
  entries: { key: number; value: unknown };
  index: { key: string; value: { name: string; data: unknown } };
  meta: { key: string; value: { key: string; value: unknown } };
  favorites: { key: string; value: LegacyZhFavorite };
  history: { key: string; value: LegacyZhFavorite & { viewedAt: number } };
  englishEntries: { key: number; value: unknown };
  englishIndex: { key: string; value: { name: string; data: unknown } };
  englishFavorites: { key: string; value: LegacyEnFavorite };
  englishHistory: {
    key: string;
    value: LegacyEnFavorite & { viewedAt: number };
  };
  examplePacks: { key: string; value: unknown };
  relatedPacks: { key: string; value: unknown };
  aiEntries: { key: string; value: StoredAiEntry };
  aiReports: { key: string; value: StoredAiReport };
  exampleIndex: {
    key: string;
    value: { word: string; items: ReusedExample[] };
  };
  aiFavorites: { key: string; value: AiSavedTerm };
  aiHistory: { key: string; value: AiRecentTerm };
  recentLookups: { key: string; value: RecentLookup };
}

const DB_NAME = "souzi";
let dbPromise: Promise<IDBPDatabase<SouziDB>> | null = null;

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

/** Copy legacy local-dictionary favorites into the LLM favorites store once. */
export async function migrateLegacyFavorites(): Promise<void> {
  const db = await getDB();
  const done = await db.get("meta", "llm-only-migration");
  if (done) return;

  const existing = new Set(
    (await db.getAll("aiFavorites")).map((item) => item.term),
  );
  const legacyZh = await db.getAll("favorites");
  const legacyEn = await db.getAll("englishFavorites");

  const tx = db.transaction(["aiFavorites", "meta"], "readwrite");
  for (const item of legacyZh) {
    const term = item.simp.trim().toLowerCase();
    if (!term || existing.has(term)) continue;
    const saved: AiSavedTerm = {
      term,
      direction: "zh",
      headword: item.simp,
      pinyin: item.pinyin,
      gloss: item.definitions.slice(0, 2).join(" · "),
      savedAt: item.savedAt,
    };
    await tx.objectStore("aiFavorites").put(saved);
    existing.add(term);
  }
  for (const item of legacyEn) {
    const term = item.word.trim().toLowerCase();
    if (!term || existing.has(term)) continue;
    const saved: AiSavedTerm = {
      term,
      direction: "en",
      headword: item.word,
      phonetic: item.phonetic,
      gloss: item.translations.slice(0, 2).join(" · "),
      savedAt: item.savedAt,
    };
    await tx.objectStore("aiFavorites").put(saved);
    existing.add(term);
  }
  await tx.objectStore("meta").put({
    key: "llm-only-migration",
    value: { at: Date.now() },
  });
  await tx.done;
}

export async function getAiEntry(
  term: string,
): Promise<StoredAiEntry | undefined> {
  const db = await getDB();
  return db.get("aiEntries", term);
}

export async function putAiEntry(value: StoredAiEntry): Promise<void> {
  const db = await getDB();
  await db.put("aiEntries", value);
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

export async function addRecentLookup(
  value: Omit<RecentLookup, "viewedAt">,
): Promise<void> {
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

/** Remove a recent row from every store that can recreate it. */
export async function removeRecentEntry(entry: {
  term: string;
  headword: string;
  direction: "en" | "zh";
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
  const tx = db.transaction(["recentLookups", "aiHistory"], "readwrite");
  const lookups = await tx.objectStore("recentLookups").getAll();
  for (const item of lookups) {
    if (
      matches(item.term) ||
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
  await tx.done;
}
