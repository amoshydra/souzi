#!/usr/bin/env node
/**
 * Build the lightweight autosuggest index used by the LLM-only lookup flow.
 *
 * ECDICT (MIT) supplies English headwords and inflected forms; HSK vocabulary
 * supplies Chinese term suggestions. No definitions, examples or entry IDs are
 * shipped — the index is only for word completion and spelling hints.
 *
 * Usage:
 *   pnpm run data:suggestions -- /path/to/ecdict.csv
 *   # or bootstrap from an existing core payload:
 *   pnpm run data:suggestions -- public/data/ecdict-core.json.gz
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { parse } from "csv-parse/sync";

const input = resolve(process.argv[2] ?? "ecdict.csv");
const output = resolve("public/data/suggestions.json");
const MAX_WORDS = 60000;

const WORD_RE = /^[a-z][a-z' .-]*$/;
const CJK_RE = /[\u3400-\u9fff]/;

function normalizeWord(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ");
}

function formValues(exchange) {
  const out = [];
  for (const part of String(exchange ?? "").split("/")) {
    const [kind, value] = part.split(":");
    if (!value || kind === "0" || kind === "1") continue;
    for (const raw of value.split(/\s+/)) {
      const form = normalizeWord(raw);
      if (form.length > 1 && WORD_RE.test(form) && /[aeiouy]/.test(form)) {
        out.push(form);
      }
    }
  }
  return out;
}

function rankOf(item) {
  const ranks = [item.bnc, item.frq].filter((value) => value > 0);
  const rank = ranks.length ? Math.min(...ranks) : 1e9;
  return rank - Math.min(item.collins, 1) * 100 - Math.min(item.oxford, 1) * 100;
}

function loadItems() {
  if (input.endsWith(".gz") || input.endsWith(".json")) {
    const raw = readFileSync(input);
    const text = input.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
    const payload = JSON.parse(text);
    if (!Array.isArray(payload.entries)) throw new Error("Input JSON has no entries array");
    return payload.entries.map((entry) => ({
      word: String(entry.word ?? ""),
      exchange: String(entry.exchange ?? ""),
      bnc: Number(entry.bnc) || 0,
      frq: Number(entry.frq) || 0,
      collins: Number(entry.collins) || 0,
      oxford: Number(entry.oxford) || 0,
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      hasChinese: Array.isArray(entry.translations) && entry.translations.some((line) => CJK_RE.test(String(line))),
    }));
  }

  const rows = parse(readFileSync(input, "utf8"), {
    columns: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
  });
  return rows.map((row) => ({
    word: String(row.word ?? "").trim(),
    exchange: String(row.exchange ?? ""),
    bnc: Number.parseInt(String(row.bnc ?? "").trim(), 10) || 0,
    frq: Number.parseInt(String(row.frq ?? "").trim(), 10) || 0,
    collins: Number.parseInt(String(row.collins ?? "").trim(), 10) || 0,
    oxford: Number.parseInt(String(row.oxford ?? "").trim(), 10) || 0,
    tags: String(row.tag ?? "").trim().split(/\s+/).filter(Boolean),
    hasChinese: CJK_RE.test(String(row.translation ?? "")),
  }));
}

const seenWords = new Map();
for (const item of loadItems()) {
  const word = normalizeWord(item.word);
  if (!word || word.length > 40 || !WORD_RE.test(word) || !item.hasChinese) continue;
  const rank = rankOf(item);
  const existing = seenWords.get(word);
  if (existing === undefined || rank < existing) seenWords.set(word, rank);
  for (const form of formValues(item.exchange)) {
    const formRank = rank + 10_000;
    const current = seenWords.get(form);
    if (current === undefined || formRank < current) seenWords.set(form, formRank);
  }
}

const words = [...seenWords.entries()]
  .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
  .slice(0, MAX_WORDS)
  .map(([word]) => word);

let chinese = [];
try {
  const levels = JSON.parse(readFileSync(resolve("scripts/data/hsk30.json"), "utf8"));
  chinese = Object.entries(levels)
    .filter(([word]) => /^[\u3400-\u9fff]+$/.test(word))
    .sort((a, b) => Number(a[1]) - Number(b[1]) || a[0].localeCompare(b[0]))
    .map(([word]) => word);
} catch {
  // Chinese suggestions are optional.
}

mkdirSync(resolve("public/data"), { recursive: true });
const payload = {
  version: 1,
  source: "ECDICT (MIT) words and forms; HSK 3.0 (MIT) Chinese terms",
  words,
  chinese,
  examples: ["serendipity", "ephemeral", "犹豫", "的确"],
};
const json = JSON.stringify(payload);
writeFileSync(output, json + "\n");
console.log(`suggestions: ${words.length} English, ${chinese.length} Chinese, ${(json.length / 1024).toFixed(0)} KB`);
