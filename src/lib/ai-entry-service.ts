/**
 * Entry service: cache first, then a two-phase model call.
 *
 * Core (senses + examples) is stored and returned as soon as it lands so the UI
 * can render; extras (collocations, synonyms, …) update the same record later.
 */
import {
  flattenExamples,
  normalizeAiTerm,
  requestAiCore,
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

export async function cachedEntry(
  term: string,
): Promise<GeneratedEntry | null> {
  const normalized = normalizeAiTerm(term);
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
): Promise<GeneratedEntry> {
  const key = normalizeAiTerm(term);
  const existing = inFlight.get(key);
  if (existing) return existing;
  const promise = runGenerate(config, term, onPhase).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, promise);
  return promise;
}

async function runGenerate(
  config: AiProviderConfig,
  term: string,
  onPhase?: (phase: "core" | "extras", entry: AiEntry) => void,
): Promise<GeneratedEntry> {
  const normalized = normalizeAiTerm(term);
  const cached = await cachedEntry(normalized);
  if (cached && cached.entry.senses?.length) {
    recordCacheHit();
    recordReuse(cached.reused.length);
    return cached;
  }

  const reused = await reuseExamples(normalized, []);
  recordReuse(reused.length);

  const core = await requestAiCore(config, normalized);
  recordCore(core.meta);
  await putAiEntry({
    term: normalized,
    entry: core.entry,
    meta: core.meta,
    savedAt: Date.now(),
  });
  onPhase?.("core", core.entry);

  try {
    const extras = await requestAiExtras(config, normalized);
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
): Promise<GeneratedEntry> {
  const normalized = normalizeAiTerm(term);
  const record = await getAiEntry(normalized);
  const reused = await reuseExamples(normalized, []);
  void record;
  const core = await requestAiCore(config, normalized);
  recordCore(core.meta);
  await putAiEntry({ term: normalized, entry: core.entry, meta: core.meta, savedAt: Date.now() });
  onPhase?.("core", core.entry);
  const extras = await requestAiExtras(config, normalized);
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
