#!/usr/bin/env python3
"""LLM-first dictionary redesign prototype.

The entry view is generated content only: the model's senses, examples and usage
details populate the page. The bundled dictionary is a fallback shown only when
offline mode is on.

Run:
    LLM_API_KEY=... python3 prototype/server.py --port 8120
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import threading
import time
import uuid
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

BASE = "https://opencode.ai/zen/go/v1"
MODEL = "deepseek-v4.1-flash"
ROOT = Path(__file__).resolve().parent.parent
CACHE_PATH = Path("/tmp/opencode/prototype-cache.json")

CORE_EN = """You write the core of a learner entry for an English-Chinese dictionary.
Given a search term, return one JSON object and nothing else.
Shape:
{"kind":"word|phrase|acronym|brand|unknown","headword":"normal spelling",
 "senses":[{"pos":"n.","zh":"short Chinese gloss","en":"short English gloss",
            "examples":[{"en":"sentence","zh":"translation"}]}],
 "confidence":0.0,"caveat":{"en":"short English sentence","zh":"一句简短的中文说明"}}
Rules: 1 to 3 senses, most common first; each sense has 1 to 3 examples; examples
are 6 to 14 words, everyday, and use the term in that sense; the term appears in
every example; Chinese is fully Chinese (quoted English allowed); if unsure give
the best guess, set confidence below 0.4 and explain in both caveat fields."""

CORE_ZH = """You write the core of a learner entry for a Chinese-English dictionary.
Given a Chinese search term, return one JSON object and nothing else.
Shape:
{"kind":"word|phrase|unknown","headword":"中文","pinyin":"拼音",
 "senses":[{"pos":"动","zh":"中文释义","en":"English equivalent",
            "examples":[{"zh":"中文例句","en":"English translation"}]}],
 "confidence":0.0,"caveat":{"en":"short English sentence","zh":"一句简短的中文说明"}}
Rules: 1 to 3 senses; each sense has 1 to 3 examples; examples are 8 to 20
Chinese characters, everyday, contain the term; English translations natural;
Chinese definition stays Chinese; if unsure give the best guess and explain."""

EXTRAS_EN = """You add usage details to an English-Chinese learner entry.
Return one JSON object and nothing else.
Shape:
{"collocations":[{"en":"make a decision","zh":"做决定"}],
 "synonyms":[{"word":"verdict","note":"中文说明差别"}],
 "antonyms":[{"word":"indecision","note":"中文说明"}],
 "phrases":[{"en":"come to a decision","zh":"作出决定"}],
 "family":[{"word":"decisive","pos":"adj.","zh":"果断的"}],
 "note":"one learner-facing tip in Chinese, or empty string"}
Rules: 3-5 collocations, 3-5 synonyms, 1-3 antonyms, 2-4 phrases containing the
term, 1-4 family words; every word must be real; Chinese text is Chinese."""

EXTRAS_ZH = """You add usage details to a Chinese-English learner entry.
Return one JSON object and nothing else.
Shape:
{"collocations":[{"en":"常见搭配","zh":"打卡上班"}],
 "synonyms":[{"word":"近义词","note":"中文说明差别"}],
 "antonyms":[{"word":"反义词","note":"中文说明"}],
 "phrases":[{"en":"短语或成语","zh":"中文解释"}],
 "family":[{"word":"相关词","pos":"","zh":"中文解释"}],
 "note":"one learner-facing tip in Chinese, or empty string"}
Rules: 3-5 collocations, 3-5 near-synonyms, 1-3 antonyms, 2-4 phrases containing
the term, 1-4 related words; Chinese text is Chinese, English fields hold the
English meaning."""

ATTEMPTS = [
    {"response_format": {"type": "json_object"}, "reasoning_effort": "off"},
    {"response_format": {"type": "json_object"}},
    {},
]


def call(system: str, term: str, timeout: int = 90) -> tuple[dict, dict]:
    key = os.environ["LLM_API_KEY"]
    last: Exception | None = None
    for extra in ATTEMPTS:
        body = {
            "model": MODEL,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": f"Term: {term}"},
            ],
            "temperature": 0.4,
            "max_tokens": 800,
            **extra,
        }
        request = urllib.request.Request(
            f"{BASE}/chat/completions",
            data=json.dumps(body).encode(),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {key}",
                "User-Agent": "souzi-prototype/1",
                "x-opencode-session": uuid.uuid4().hex,
            },
            method="POST",
        )
        started = time.time()
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                payload = json.load(response)
        except urllib.error.HTTPError as error:
            last = error
            if error.code in (400, 422):
                continue
            raise
        content = payload["choices"][0]["message"]["content"]
        start, end = content.find("{"), content.rfind("}")
        if start == -1:
            raise ValueError("no JSON object")
        usage = payload.get("usage", {})
        return json.loads(content[start : end + 1]), {
            "ms": int((time.time() - started) * 1000),
            "model": MODEL,
            "promptTokens": usage.get("prompt_tokens"),
            "completionTokens": usage.get("completion_tokens"),
        }
    raise RuntimeError(f"upstream rejected request: {last}")


class Data:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.cache: dict[str, dict] = {}
        if CACHE_PATH.exists():
            try:
                self.cache = json.loads(CACHE_PATH.read_text())
            except json.JSONDecodeError:
                self.cache = {}
        self.core_words: dict[str, dict] = {}
        core = ROOT / "public/data/ecdict-core.json.gz"
        if core.exists():
            with gzip.open(core, "rt", encoding="utf-8") as handle:
                payload = json.load(handle)
            for entry in payload.get("entries", []):
                word = (entry.get("word") or "").strip().lower()
                if word:
                    self.core_words[word] = entry
        self.english_words: list[tuple[int, str, str]] = []
        for word, entry in self.core_words.items():
            translations = entry.get("translations") or []
            note = translations[0] if translations else ""
            self.english_words.append((int(entry.get("frq") or 10**9), word, note))
        self.english_words.sort()
        self.hsk: dict[str, int] = {}
        hsk_path = ROOT / "src/data/hsk30.json"
        if hsk_path.exists():
            self.hsk = json.loads(hsk_path.read_text())
        self.examples: dict[str, list] = {}
        pack = Path("/tmp/opencode/examples-v2.json.gz")
        if pack.exists():
            with gzip.open(pack, "rt", encoding="utf-8") as handle:
                self.examples = json.load(handle).get("examples", {})

    def save(self) -> None:
        CACHE_PATH.write_text(json.dumps(self.cache, ensure_ascii=False))

    def key(self, term: str, direction: str) -> str:
        return f"{direction}:{term.strip().lower()}"

    def reused(self, term: str, direction: str, exclude: list[str]) -> list[dict]:
        needle = re.compile(rf"\b{re.escape(term.lower())}\b")
        seen = {text.lower() for text in exclude}
        out: list[dict] = []
        for key, record in self.cache.items():
            if key == self.key(term, direction):
                continue
            entry = record.get("core") or {}
            for sense in entry.get("senses", []):
                for example in sense.get("examples", []):
                    text = (example.get("en") or "").lower()
                    if not text or text in seen or not needle.search(text):
                        continue
                    seen.add(text)
                    out.append(
                        {
                            "en": example.get("en"),
                            "zh": example.get("zh"),
                            "source": entry.get("headword", ""),
                        }
                    )
                    if len(out) >= 3:
                        return out
        return out

    def suggest(self, query: str, limit: int = 8) -> list[dict]:
        query = query.strip().lower()
        if not query:
            return []
        if re.search(r"[\u3400-\u9fff]", query):
            out = [
                {"term": word, "note": f"HSK {level}"}
                for word, level in self.hsk.items()
                if word.startswith(query)
            ]
            out.sort(key=lambda item: (item["note"], item["term"]))
            return out[:limit]
        out = []
        for _, word, note in self.english_words:
            if word.startswith(query) and word != query:
                out.append({"term": word, "note": note[:28]})
                if len(out) >= limit:
                    break
        return out

    def static_entry(self, term: str, direction: str) -> dict | None:
        if direction == "zh":
            return None
        entry = self.core_words.get(term.strip().lower())
        if not entry:
            return None
        translations = entry.get("translations") or []
        definitions = entry.get("definitions") or []
        senses = []
        for index, translation in enumerate(translations[:3]):
            head, _, rest = translation.partition(". ")
            pos = head + "." if rest else ""
            zh = rest or translation
            senses.append(
                {
                    "pos": pos,
                    "zh": zh,
                    "en": definitions[index] if index < len(definitions) else "",
                    "examples": [],
                }
            )
        examples = [
            {"en": item["text"], "zh": item["translation"]}
            for item in (self.examples.get(term.strip().lower()) or [])[:3]
        ]
        return {
            "kind": "word",
            "headword": entry.get("word"),
            "phonetic": entry.get("phonetic") or "",
            "senses": senses,
            "collocations": [],
            "synonyms": [],
            "antonyms": [],
            "phrases": [],
            "family": [],
            "note": "",
            "confidence": None,
            "caveat": {"en": "", "zh": ""},
            "offline": True,
            "examples": examples,
        }


MORE_EN = """You extend an existing English-Chinese learner entry.
Given a term, the sense to illustrate, and its existing examples, write NEW
examples in different everyday situations, without repeating existing sentences.
Return one JSON object: {"examples":[{"en":"sentence","zh":"translation"}]}
Rules: 3 examples; each is 12 to 20 words long and longer than every existing
example; the term appears in each sentence and is used in the given sense;
Chinese is fully Chinese (quoted English allowed)."""

MORE_ZH = """You extend an existing Chinese-English learner entry.
Given a Chinese term, the sense to illustrate, and its existing examples, write
NEW examples in different everyday situations, without repeating existing ones.
Return one JSON object: {"examples":[{"zh":"中文例句","en":"English translation"}]}
Rules: 3 examples; each is 16 to 30 characters long and longer than every
existing example; the term appears in each sentence and is used in the given
sense; English translations natural."""

DATA = Data()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8120)
    args = parser.parse_args()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a) -> None:
            pass

        def send_json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            params = parse_qs(parsed.query)
            if parsed.path in ("/", "/index.html"):
                body = (ROOT / "prototype/index.html").read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if parsed.path == "/api/suggest":
                query = (params.get("q") or [""])[0]
                self.send_json(200, {"suggestions": DATA.suggest(query)})
                return
            if parsed.path == "/api/static":
                term = (params.get("term") or [""])[0]
                direction = (params.get("direction") or ["en"])[0]
                entry = DATA.static_entry(term, direction)
                self.send_json(200, {"entry": entry})
                return
            self.send_error(404)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            length = int(self.headers.get("Content-Length") or 0)
            payload = json.loads(self.rfile.read(length) or b"{}")
            term = " ".join(str(payload.get("term", "")).split()).strip()
            direction = payload.get("direction", "en")
            if not term:
                self.send_json(400, {"error": "term required"})
                return
            key = DATA.key(term, direction)
            record = DATA.cache.get(key, {})
            try:
                if parsed.path == "/api/core":
                    if record.get("core"):
                        entry = json.loads(json.dumps(record["core"]))
                        more = record.get("more") or {}
                        if isinstance(more, list):
                            more = {"0": more}
                        for index, items in more.items():
                            try:
                                sense_index = int(index)
                            except ValueError:
                                continue
                            senses = entry.get("senses") or []
                            if 0 <= sense_index < len(senses):
                                senses[sense_index].setdefault("examples", []).extend(items)
                        self.send_json(200, {"entry": entry, "meta": record.get("meta", {}), "cached": True})
                        return
                    entry, meta = call(CORE_ZH if direction == "zh" else CORE_EN, term)
                    with DATA.lock:
                        DATA.cache[key] = {"core": entry, "meta": meta}
                        DATA.save()
                    reused = DATA.reused(term, direction, [])
                    self.send_json(200, {"entry": entry, "meta": meta, "reused": reused, "cached": False})
                    return
                if parsed.path == "/api/more":
                    existing = [str(item) for item in payload.get("existing", []) if item]
                    system = MORE_ZH if direction == "zh" else MORE_EN
                    sense = payload.get("sense") or {}
                    prompt = (
                        f"Term: {term}\n"
                        f"Sense: {sense.get('zh', '')} ({sense.get('en', '')})\n"
                        "Existing examples:\n"
                        + "\n".join(f"- {item}" for item in existing[:8])
                    )
                    key2 = os.environ["LLM_API_KEY"]
                    body = {
                        "model": MODEL,
                        "messages": [
                            {"role": "system", "content": system},
                            {"role": "user", "content": prompt},
                        ],
                        "temperature": 0.6,
                        "max_tokens": 700,
                        "response_format": {"type": "json_object"},
                        "reasoning_effort": "off",
                    }
                    request = urllib.request.Request(
                        f"{BASE}/chat/completions",
                        data=json.dumps(body).encode(),
                        headers={
                            "Content-Type": "application/json",
                            "Authorization": f"Bearer {key2}",
                            "User-Agent": "souzi-prototype/1",
                            "x-opencode-session": uuid.uuid4().hex,
                        },
                        method="POST",
                    )
                    with urllib.request.urlopen(request, timeout=120) as response:
                        payload2 = json.load(response)
                    content = payload2["choices"][0]["message"]["content"]
                    start, end = content.find("{"), content.rfind("}")
                    examples = json.loads(content[start : end + 1]).get("examples", [])
                    sense_index = int(payload.get("senseIndex") or 0)
                    with DATA.lock:
                        record = DATA.cache.setdefault(key, {})
                        more = record.get("more") or {}
                        if isinstance(more, list):
                            more = {"0": more}
                        bucket = more.setdefault(str(sense_index), [])
                        bucket.extend(examples)
                        record["more"] = more
                        DATA.save()
                    self.send_json(200, {"examples": examples})
                    return
                if parsed.path == "/api/extras":
                    if record.get("extras"):
                        self.send_json(200, {"extras": record["extras"], "meta": record.get("extrasMeta", {}), "cached": True})
                        return
                    extras, meta = call(EXTRAS_ZH if direction == "zh" else EXTRAS_EN, term)
                    with DATA.lock:
                        DATA.cache.setdefault(key, {})["extras"] = extras
                        DATA.cache[key]["extrasMeta"] = meta
                        DATA.save()
                    self.send_json(200, {"extras": extras, "meta": meta, "cached": False})
                    return
            except Exception as error:
                self.send_json(502, {"error": f"{type(error).__name__}: {error}"})
                return
            self.send_error(404)

    print(f"prototype on http://127.0.0.1:{args.port}/", flush=True)
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
