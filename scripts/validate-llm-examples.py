#!/usr/bin/env python3
"""Validate a generated examples JSONL and print a review sheet.

Checks that would have caught the defects seen in the local-model pilot:
Latin text leaking into Chinese translations, the headword being absent from
its own sentence, duplicates, and implausible lengths.

Usage:
    python3 scripts/validate-llm-examples.py build/llm-examples/pilot.jsonl \
        --words /tmp/opencode/words50.txt --sheet /tmp/opencode/review.md
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

LATIN_IN_ZH = re.compile(r"[A-Za-z]")
CJK = re.compile(r"[\u3400-\u9fff]")
SUFFIXES = ("s", "es", "ed", "ing", "er", "est", "ly", "n", "d")


def forms(word: str) -> set[str]:
    base = word.lower()
    out = {base}
    for suffix in SUFFIXES:
        out.add(base + suffix)
    if base.endswith("e"):
        out.add(base[:-1] + "ing")
        out.add(base + "d")
    if base.endswith("y"):
        out.add(base[:-1] + "ies")
        out.add(base[:-1] + "ied")
    return out


def exchange_forms(path: Path) -> dict[str, set[str]]:
    """Inflected forms from ECDICT's exchange field, e.g. p:partook/d:partaken."""
    import gzip

    with gzip.open(path, "rt", encoding="utf-8") as handle:
        payload = json.load(handle)
    table: dict[str, set[str]] = {}
    for entry in payload.get("entries", []):
        word = (entry.get("word") or "").strip().lower()
        if not word:
            continue
        values = {word}
        for part in (entry.get("exchange") or "").split("/"):
            _, _, value = part.partition(":")
            for form in value.split():
                if form:
                    values.add(form.lower())
        table[word] = values
    return table


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("path")
    parser.add_argument("--words", default=None)
    parser.add_argument("--sheet", default=None)
    parser.add_argument("--per-word", type=int, default=5)
    parser.add_argument("--core", default=None,
                        help="ecdict-core.json.gz, for irregular inflected forms")
    args = parser.parse_args()

    inflections = exchange_forms(Path(args.core)) if args.core else {}

    rows = []
    problems = []
    seen_sentences: dict[str, str] = {}

    for line_no, line in enumerate(Path(args.path).read_text().splitlines(), 1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
        except json.JSONDecodeError as error:
            problems.append(f"line {line_no}: invalid JSON ({error})")
            continue
        word = item.get("word", "")
        examples = item.get("examples") or []
        if len(examples) != args.per_word:
            problems.append(f"{word}: {len(examples)} examples, expected {args.per_word}")
        form_set = forms(word) | inflections.get(word, set())
        for example in examples:
            en = (example.get("en") or "").strip()
            zh = (example.get("zh") or "").strip()
            if not en or not zh:
                problems.append(f"{word}: empty sentence")
                continue
            if LATIN_IN_ZH.search(zh):
                problems.append(f"{word}: Latin text in Chinese -> {zh[:60]}")
            if not CJK.search(zh):
                problems.append(f"{word}: Chinese missing -> {zh[:60]}")
            words_in_en = re.findall(r"[a-z']+", en.lower())
            if not any(w in form_set for w in words_in_en) and word.lower() not in en.lower():
                problems.append(f"{word}: headword missing -> {en[:60]}")
            if not 4 <= len(words_in_en) <= 16:
                problems.append(f"{word}: odd length ({len(words_in_en)} words) -> {en[:60]}")
            key = en.lower()
            if key in seen_sentences and seen_sentences[key] != word:
                problems.append(f"{word}: duplicate of {seen_sentences[key]} -> {en[:60]}")
            seen_sentences.setdefault(key, word)
        rows.append((word, examples))

    if args.words:
        wanted = [w.strip() for w in Path(args.words).read_text().split() if w.strip()]
        got = {row[0] for row in rows}
        for word in wanted:
            if word not in got:
                problems.append(f"{word}: not generated")

    print(f"{len(rows)} words, {sum(len(r[1]) for r in rows)} sentences")
    print(f"{len(problems)} problems")
    for problem in problems[:40]:
        print("  -", problem)

    if args.sheet:
        with Path(args.sheet).open("w", encoding="utf-8") as sheet:
            sheet.write("# Example review sheet\n\n")
            sheet.write(f"{len(rows)} words, {len(problems)} flagged problems\n\n")
            for word, examples in rows:
                sheet.write(f"## {word}\n\n")
                for example in examples:
                    sheet.write(f"- {example['en']}\n  {example['zh']}\n")
                sheet.write("\n")
        print(f"sheet: {args.sheet}")

    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
