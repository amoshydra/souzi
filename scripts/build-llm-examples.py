#!/usr/bin/env python3
"""Generate English–Chinese usage examples for dictionary words with an LLM.

Works against any OpenAI-compatible endpoint (llama-server, Ollama, vLLM,
OpenAI, OpenRouter, ...). Output is a resumable JSONL file keyed by word so a
batch can be stopped, inspected, and continued without paying twice.

Usage:
    python3 scripts/build-llm-examples.py \
        --endpoint http://127.0.0.1:11434/v1 \
        --model Qwen4-Unsloth-IQ3-256k \
        --out build/llm-examples/pilot.jsonl \
        --limit 50 \
        --examples 5

Point --core and --pack at the bundled dictionary and the current Tatoeba pack
to only generate for words that are missing examples.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import random
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SYSTEM = (
    "You write example sentences for an English-Chinese learner's dictionary. "
    "For the given English word, write natural sentences a native speaker would "
    "actually say, 6 to 14 words long, each in a different everyday situation. "
    "Use the word in its most common meaning unless a note says otherwise. "
    "Do not use proper nouns. Do not number the sentences. "
    "Translate each sentence into natural Simplified Chinese. "
    "Return only JSON: {\"examples\": [{\"en\": \"...\", \"zh\": \"...\"}]}"
)

WORD_RE = re.compile(r"^[a-z][a-z' -]*$")


def load_core_words(path: Path) -> list[dict]:
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        payload = json.load(handle)
    out = []
    for entry in payload.get("entries", []):
        word = (entry.get("word") or "").strip().lower()
        if word and WORD_RE.match(word):
            translations = entry.get("translations") or []
            definitions = entry.get("definitions") or []
            out.append(
                {
                    "word": word,
                    "translation": (translations[0] if translations else "").strip(),
                    "definition": (definitions[0] if definitions else "").strip(),
                    "pos": (entry.get("pos") or "").strip(),
                }
            )
    return out


def load_example_counts(path: Path) -> dict[str, int]:
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        payload = json.load(handle)
    return {word: len(items) for word, items in payload.get("examples", {}).items()}


def done_words(path: Path) -> set[str]:
    seen = set()
    if not path.exists():
        return seen
    with path.open("rt", encoding="utf-8") as handle:
        for line in handle:
            try:
                seen.add(json.loads(line)["word"])
            except Exception:
                continue
    return seen


def call(endpoint: str, model: str, key: str | None, word: dict, count: int,
         timeout: int, retries: int, reasoning_effort: str | None,
         session_id: str) -> dict:
    prompt = (
        f"Word: {word['word']}\n"
        f"Part of speech: {word['pos'] or 'unknown'}\n"
        f"Dictionary gloss: {word.get('translation') or 'n/a'}\n"
        f"English definition: {word.get('definition') or 'n/a'}\n"
        f"Write {count} example sentences."
    )
    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.7,
        "max_tokens": 700,
        "response_format": {"type": "json_object"},
    }
    if reasoning_effort:
        body["reasoning_effort"] = reasoning_effort
    data = json.dumps(body).encode()
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "souzi-examples/1.0",
        # Required by the OpenCode Go gateway; ignored elsewhere.
        "x-opencode-session": session_id,
    }
    if key:
        headers["Authorization"] = f"Bearer {key}"

    last_error = None
    for attempt in range(retries + 1):
        request = urllib.request.Request(
            f"{endpoint.rstrip('/')}/chat/completions",
            data=data,
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                payload = json.load(response)
            content = payload["choices"][0]["message"]["content"]
            parsed = json.loads(extract_json(content))
            examples = [
                {"en": str(item["en"]).strip(), "zh": str(item["zh"]).strip()}
                for item in parsed.get("examples", [])
                if item.get("en") and item.get("zh")
            ]
            if not examples:
                raise ValueError("no examples in response")
            usage = payload.get("usage", {})
            return {
                "word": word["word"],
                "pos": word["pos"],
                "gloss": word["translation"],
                "examples": examples[:count],
                "model": model,
                "prompt_tokens": usage.get("prompt_tokens"),
                "completion_tokens": usage.get("completion_tokens"),
                "ts": int(time.time()),
            }
        except (urllib.error.URLError, urllib.error.HTTPError, ValueError,
                KeyError, json.JSONDecodeError, TimeoutError) as error:
            last_error = error
            time.sleep(min(2 ** attempt, 20))
    raise RuntimeError(f"{word['word']}: {last_error}")


def extract_json(text: str) -> str:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\n?|\n?```$", "", text).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("no JSON object")
    return text[start : end + 1]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--endpoint", default="http://127.0.0.1:11434/v1")
    parser.add_argument("--model", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--core", default="public/data/ecdict-core.json.gz")
    parser.add_argument("--pack", default=None,
                        help="examples pack; only generate for thin coverage")
    parser.add_argument("--min-existing", type=int, default=3)
    parser.add_argument("--examples", type=int, default=5)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--words", default=None,
                        help="comma-separated exact words, overrides discovery")
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--timeout", type=int, default=180)
    parser.add_argument("--retries", type=int, default=3)
    parser.add_argument("--shuffle", action="store_true")
    parser.add_argument("--reasoning-effort", default="off",
                        choices=["off", "low", "medium", "high"])
    args = parser.parse_args()

    key = os.environ.get("LLM_API_KEY")
    session_id = os.environ.get("LLM_SESSION_ID") or __import__("uuid").uuid4().hex
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    words = load_core_words(Path(args.core))
    if args.words:
        wanted = [w.strip().lower() for w in args.words.split(",") if w.strip()]
        index = {w["word"]: w for w in words}
        words = [index.get(w, {"word": w, "translation": "", "pos": ""})
                 for w in wanted]
    if args.pack:
        counts = load_example_counts(Path(args.pack))
        words = [w for w in words if counts.get(w["word"], 0) < args.min_existing]
        words.sort(key=lambda w: counts.get(w["word"], 0))
    seen = done_words(out_path)
    words = [w for w in words if w["word"] not in seen]
    if args.shuffle:
        random.shuffle(words)
    if args.limit:
        words = words[: args.limit]

    print(f"{len(words)} words to generate -> {out_path}", flush=True)
    lock = threading.Lock()
    counters = {"ok": 0, "fail": 0, "in": 0, "out": 0}
    failures: list[str] = []

    def worker(item: dict) -> None:
        try:
            result = call(args.endpoint, args.model, key, item, args.examples,
                          args.timeout, args.retries, args.reasoning_effort,
                          session_id)
        except Exception as error:  # keep the batch alive
            with lock:
                counters["fail"] += 1
                failures.append(str(error))
            print(f"FAIL {error}", flush=True)
            return
        with lock:
            with out_path.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(result, ensure_ascii=False) + "\n")
            counters["ok"] += 1
            counters["in"] += result["prompt_tokens"] or 0
            counters["out"] += result["completion_tokens"] or 0
            if counters["ok"] % 10 == 0:
                print(f"... {counters['ok']} ok, {counters['fail']} failed, "
                      f"{counters['in']} in / {counters['out']} out tokens",
                      flush=True)

    with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        list(pool.map(worker, words))

    print(json.dumps({"ok": counters["ok"], "fail": counters["fail"],
                      "prompt_tokens": counters["in"],
                      "completion_tokens": counters["out"],
                      "failures": failures[:5]}, indent=2), flush=True)
    return 0 if counters["fail"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
