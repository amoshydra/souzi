/**
 * Local-only usage counters for AI entries. Nothing leaves the device; this is
 * the "monitoring" panel the owner sees in Settings.
 */

export type AiUsage = {
  entries: number;
  coreIn: number;
  coreOut: number;
  extraIn: number;
  extraOut: number;
  calls: number;
  cacheHits: number;
  reusedExamples: number;
  startedAt: number;
};

const KEY = "souzi-ai-usage";

const EMPTY: AiUsage = {
  entries: 0,
  coreIn: 0,
  coreOut: 0,
  extraIn: 0,
  extraOut: 0,
  calls: 0,
  cacheHits: 0,
  reusedExamples: 0,
  startedAt: Date.now(),
};

export function loadUsage(): AiUsage {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...EMPTY };
    return { ...EMPTY, ...(JSON.parse(raw) as Partial<AiUsage>) };
  } catch {
    return { ...EMPTY };
  }
}

function update(change: Partial<AiUsage>): void {
  const usage = loadUsage();
  const next: AiUsage = { ...usage };
  for (const [key, value] of Object.entries(change) as [keyof AiUsage, number][]) {
    next[key] = (next[key] ?? 0) + value;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // counters are best-effort
  }
  window.dispatchEvent(new CustomEvent("souzi-ai-usage"));
}

export function recordCore(meta?: { promptTokens?: number; completionTokens?: number }): void {
  update({
    entries: 1,
    calls: 1,
    coreIn: meta?.promptTokens ?? 0,
    coreOut: meta?.completionTokens ?? 0,
  });
}

export function recordExtras(meta?: { promptTokens?: number; completionTokens?: number }): void {
  update({
    calls: 1,
    extraIn: meta?.promptTokens ?? 0,
    extraOut: meta?.completionTokens ?? 0,
  });
}

export function recordCacheHit(): void {
  update({ cacheHits: 1 });
}

export function recordReuse(count: number): void {
  if (count > 0) update({ reusedExamples: count });
}

export function resetUsage(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...EMPTY, startedAt: Date.now() }));
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent("souzi-ai-usage"));
}

