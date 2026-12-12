import type { EnglishEntry, Entry } from "../types";
import { englishFrequency } from "./english";

/**
 * Learner-facing "when should I learn this?" signals.
 *
 * These are presentation signals, not claims about exact CEFR levels. Keep the
 * output small and plain-language: one frequency bucket, the earliest exam
 * list a word belongs to, and the learner-dictionary markers.
 */

export type FrequencyBucket =
  | "top500"
  | "top1000"
  | "top2000"
  | "top5000"
  | "top10000";

export type ExamKey =
  | "zk"
  | "gk"
  | "cet4"
  | "cet6"
  | "ky"
  | "toefl"
  | "ielts"
  | "gre";

export type LevelSignal =
  | { kind: "frequency"; bucket: FrequencyBucket }
  | { kind: "exam"; exam: ExamKey }
  | { kind: "oxford" }
  | { kind: "collins"; stars: number }
  | { kind: "hsk"; level: number };

const EXAM_ORDER: ExamKey[] = [
  "zk",
  "gk",
  "cet4",
  "cet6",
  "ky",
  "toefl",
  "ielts",
  "gre",
];

const NO_RANK = 1e9;

function frequencyBucket(rank: number): FrequencyBucket | null {
  if (!Number.isFinite(rank) || rank <= 0 || rank >= NO_RANK) return null;
  if (rank <= 500) return "top500";
  if (rank <= 1_000) return "top1000";
  if (rank <= 2_000) return "top2000";
  if (rank <= 5_000) return "top5000";
  if (rank <= 10_000) return "top10000";
  return null;
}

export function englishLevelSignals(entry: EnglishEntry): LevelSignal[] {
  const signals: LevelSignal[] = [];

  const bucket = frequencyBucket(englishFrequency(entry));
  if (bucket) signals.push({ kind: "frequency", bucket });

  // Show the earliest exam list rather than every cumulative tag. A word on
  // 中考 is also on 高考, CET-4, etc.; the earliest tag answers "when".
  const exam = EXAM_ORDER.find((tag) => entry.tags.includes(tag));
  if (exam) signals.push({ kind: "exam", exam });

  if (entry.oxford > 0) signals.push({ kind: "oxford" });
  if (entry.collins >= 4) {
    signals.push({ kind: "collins", stars: entry.collins });
  }

  return signals;
}

export function chineseLevelSignals(entry: Entry): LevelSignal[] {
  const signals: LevelSignal[] = [];

  if (entry.hsk) signals.push({ kind: "hsk", level: entry.hsk });

  // Starter entries use a synthetic fallback rank, so only show a frequency
  // bucket for a real imported CC-CEDICT entry.
  if (entry.source === "cedict" && entry.frequency) {
    const bucket = frequencyBucket(entry.frequency);
    if (bucket) signals.push({ kind: "frequency", bucket });
  }

  return signals;
}
