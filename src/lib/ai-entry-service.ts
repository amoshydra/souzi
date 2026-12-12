/**
 * Entry service: cache first, then a two-phase model call.
 *
 * Core (senses + examples) is stored and returned as soon as it lands so the UI
 * can render; extras (collocations, synonyms, …) update the same record later.
 */
import {
  flattenExamples,
  normalizeAiTerm,
  requestMoreExamples,
  type AiDirection,
  type AiExample,
  partialAiEntry,
  requestAiCore,
  requestAiCoreStream,
  requestAiExtras,
  type AiEntry,
  type AiMeta,
  type AiProviderConfig,
} from "./ai-provider";
import {
  getAiEntry,
  indexGeneratedExamples,
  putAiEntry,
  putAiReport,
  reuseExamples,
  type ReusedExample,
} from "./db";
import { recordCacheHit, recordCore, recordExtras, recordReuse } from "./ai-usage";

export type GeneratedEntry = {
  entry: AiEntry;
  meta: AiMeta;
  reused: ReusedExample[];
  cached: boolean;
};

function cacheKey(term: string, direction: AiDirection): string {
  const normalized = normalizeAiTerm(term);
  return direction === "zh" ? `zh:${normalized}` : normalized;
}

function hasExtras(entry: AiEntry): boolean {
  return Boolean(
    (entry.collocations?.length ?? 0) +
      (entry.phrases?.length ?? 0) +
      (entry.synonyms?.length ?? 0) +
      (entry.antonyms?.length ?? 0) +
      (entry.family?.length ?? 0) ||
      entry.note,
  );
}

export async function ensureExtras(
  config: AiProviderConfig,
  term: string,
  direction: AiDirection = "en",
): Promise<AiEntry | null> {
  const key = cacheKey(term, direction);
  const record = await getAiEntry(key);
  const entry = record?.entry as AiEntry | undefined;
  if (!entry || hasExtras(entry)) return entry ?? null;
  const extras = await requestAiExtras(config, term, direction);
  recordExtras(extras.meta);
  const merged: AiEntry = { ...entry, ...extras.entry };
  await putAiEntry({ term: key, entry: merged, meta: extras.meta, savedAt: Date.now() });
  await indexGeneratedExamples(key, flattenExamples(merged));
  return merged;
}

export async function cachedEntry(
  term: string,
  direction: AiDirection = "en",
): Promise<GeneratedEntry | null> {
  const normalized = cacheKey(term, direction);
  const record = await getAiEntry(normalized);
  if (!record || !record.entry) return null;
  const entry = record.entry as AiEntry;
  const reused = await reuseExamples(
    normalized,
    flattenExamples(entry).map((example) => example.en),
  );
  return { entry, meta: record.meta as AiMeta, reused, cached: true };
}

const inFlight = new Map<string, Promise<GeneratedEntry>>();

export function generateEntry(
  config: AiProviderConfig,
  term: string,
  onPhase?: (phase: "core" | "extras", entry: AiEntry) => void,
  direction: AiDirection = "en",
): Promise<GeneratedEntry> {
  const key = cacheKey(term, direction);
  const existing = inFlight.get(key);
  if (existing) return existing;
  const promise = runGenerate(config, term, onPhase, direction).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

async function runGenerate(
  config: AiProviderConfig,
  term: string,
  onPhase: ((phase: "core" | "extras", entry: AiEntry) => void) | undefined,
  direction: AiDirection,
): Promise<GeneratedEntry> {
  const normalized = cacheKey(term, direction);
  const cached = await cachedEntry(term, direction);
  if (cached && cached.entry.senses?.length) {
    recordCacheHit();
    recordReuse(cached.reused.length);
    if (!hasExtras(cached.entry)) {
      try {
        const merged = await ensureExtras(config, term, direction);
        if (merged) {
          onPhase?.("extras", merged);
          return { ...cached, entry: merged };
        }
      } catch {
        // keep the cached core; the UI can offer a retry
      }
    }
    return cached;
  }

  const reused = await reuseExamples(normalized, []);
  recordReuse(reused.length);

  const core = await requestAiCoreStream(config, term, direction, (senses) => {
    onPhase?.("core", partialAiEntry(term, senses));
  });
  recordCore(core.meta);
  await putAiEntry({
    term: normalized,
    entry: core.entry,
    meta: core.meta,
    savedAt: Date.now(),
  });
  onPhase?.("core", core.entry);

  try {
    const extras = await requestAiExtras(config, term, direction);
    recordExtras(extras.meta);
    const merged: AiEntry = { ...core.entry, ...extras.entry };
    await putAiEntry({
      term: normalized,
      entry: merged,
      meta: extras.meta,
      savedAt: Date.now(),
    });
    await indexGeneratedExamples(normalized, flattenExamples(merged));
    onPhase?.("extras", merged);
    return { entry: merged, meta: extras.meta, reused, cached: false };
  } catch {
    await indexGeneratedExamples(normalized, flattenExamples(core.entry));
    return { entry: core.entry, meta: core.meta, reused, cached: false };
  }
}

export async function regenerateEntry(
  config: AiProviderConfig,
  term: string,
  onPhase?: (phase: "core" | "extras", entry: AiEntry) => void,
  direction: AiDirection = "en",
): Promise<GeneratedEntry> {
  const normalized = cacheKey(term, direction);
  const record = await getAiEntry(normalized);
  const reused = await reuseExamples(normalized, []);
  void record;
  const core = await requestAiCoreStream(config, term, direction, (senses) => {
    onPhase?.("core", partialAiEntry(term, senses));
  });
  recordCore(core.meta);
  await putAiEntry({ term: normalized, entry: core.entry, meta: core.meta, savedAt: Date.now() });
  onPhase?.("core", core.entry);
  const extras = await requestAiExtras(config, term, direction);
  recordExtras(extras.meta);
  const merged: AiEntry = { ...core.entry, ...extras.entry };
  await putAiEntry({ term: normalized, entry: merged, meta: extras.meta, savedAt: Date.now() });
  await indexGeneratedExamples(normalized, flattenExamples(merged));
  onPhase?.("extras", merged);
  return { entry: merged, meta: extras.meta, reused, cached: false };
}

export async function reportEntry(
  term: string,
  entry: AiEntry,
  model: string,
  reason: string,
): Promise<void> {
  await putAiReport({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    term: normalizeAiTerm(term),
    reason,
    entry,
    model,
    savedAt: Date.now(),
  });
}

export function reportsToJsonl(
  reports: { term: string; reason: string; entry: unknown; model: string; savedAt: number }[],
): string {
  return `${reports
    .map((report) => JSON.stringify(report))
    .join("\n")}\n`;
}

export async function addMoreExamples(
  config: AiProviderConfig,
  term: string,
  direction: AiDirection,
  senseIndex: number,
): Promise<AiExample[]> {
  const key = cacheKey(term, direction);
  const record = await getAiEntry(key);
  const entry = record?.entry as AiEntry | undefined;
  const sense = entry?.senses?.[senseIndex];
  if (!entry || !sense) return [];
  const existing = (sense.examples ?? []).map((example) =>
    direction === "zh" ? example.zh : example.en,
  );
  const { examples } = await requestMoreExamples(
    config,
    term,
    direction,
    sense,
    existing,
  );
  if (!examples.length) return [];
  sense.examples = [...(sense.examples ?? []), ...examples];
  await putAiEntry({
    term: key,
    entry,
    meta: record?.meta,
    savedAt: Date.now(),
  });
  await indexGeneratedExamples(key, examples);
  return examples;
}
