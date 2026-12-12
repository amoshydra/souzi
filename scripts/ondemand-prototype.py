#!/usr/bin/env python3
"""On-demand dictionary prototype with provider setup and a connection test.

The browser posts the provider settings here; this server holds them, calls the
OpenAI-compatible endpoint, validates the generated entry, and caches results.

Usage:
    python3 scripts/ondemand-prototype.py --port 8110
"""

from __future__ import annotations

import argparse
import gzip
import json
import re
import time
import uuid
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HAN = re.compile(r"[\u3400-\u9fff]")
LATIN = re.compile(r"[A-Za-z]")
QUOTED = re.compile(r"[“\"「『][^”\"」』]*[”\"」』]")

SYSTEM = """You write a complete learner entry for an English-Chinese dictionary.
Given a search term, return one JSON object and nothing else.

Shape:
{
  "kind": "word" | "phrase" | "acronym" | "brand" | "unknown",
  "headword": "normal spelling",
  "senses": [{"pos": "n.", "zh": "short Chinese gloss", "en": "short English gloss"}],
  "examples": [{"en": "natural sentence", "zh": "Simplified Chinese translation"}],
  "collocations": [{"en": "make a decision", "zh": "做决定"}],
  "synonyms": [{"word": "verdict", "note": "中文说明差别，如更正式"}],
  "antonyms": [{"word": "indecision", "note": "中文说明"}],
  "phrases": [{"en": "come to a decision", "zh": "作出决定"}],
  "family": [{"word": "decisive", "pos": "adj.", "zh": "果断的"}],
  "note": "one learner-facing tip in Chinese, or \\"\\"",
  "confidence": 0.0,
  "caveat": {"en": "short English sentence", "zh": "一句简短的中文说明"}
}

Rules:
- 1 to 3 senses, most common first. Only add a second sense for a different POS or
  a clearly different meaning, not a usage remark.
- 3 examples, 6 to 14 words, everyday situations, each a different context.
- 3 to 5 collocations, 3 to 5 synonyms, 1 to 3 antonyms, 2 to 4 phrases/idioms
  containing the term, 1 to 4 family words.
- Every synonym, antonym and family word must be a real English word of the same
  part of speech; put the difference from the headword in its Chinese note.
- The term must appear in every example and every phrase.
- Chinese text is fully Chinese; mention English terms in Chinese quotation marks.
- Never return empty senses or examples. If unsure, give the best guess, set
  confidence below 0.4, and explain the doubt in both caveat fields.
"""

PROVIDERS = [
    {"id": "opencode-go", "name": "OpenCode Go", "baseUrl": "https://opencode.ai/zen/go/v1"},
    {"id": "openai", "name": "OpenAI", "baseUrl": "https://api.openai.com/v1"},
    {"id": "deepseek", "name": "DeepSeek", "baseUrl": "https://api.deepseek.com/v1"},
    {"id": "openrouter", "name": "OpenRouter", "baseUrl": "https://openrouter.ai/api/v1"},
    {"id": "groq", "name": "Groq", "baseUrl": "https://api.groq.com/openai/v1"},
    {"id": "ollama", "name": "Ollama (local)", "baseUrl": "http://127.0.0.1:11434/v1"},
    {"id": "lmstudio", "name": "LM Studio (local)", "baseUrl": "http://127.0.0.1:1234/v1"},
    {"id": "custom", "name": "Custom", "baseUrl": ""},
]


def headers(key: str) -> dict:
    return {
        "Content-Type": "application/json",
        "User-Agent": "souzi-setup/0.1",
        "x-opencode-session": uuid.uuid4().hex,
        "Authorization": f"Bearer {key}",
    }


def post_json(url: str, body: dict, key: str, timeout: int) -> dict:
    request = urllib.request.Request(
        url, data=json.dumps(body).encode(), headers=headers(key), method="POST"
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)


def get_models(base: str, key: str) -> list[str]:
    request = urllib.request.Request(
        f"{base.rstrip('/')}/models", headers={"User-Agent": "souzi-setup/0.1",
                                               "x-opencode-session": uuid.uuid4().hex,
                                               "Authorization": f"Bearer {key}"}
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        payload = json.load(response)
    return sorted(m.get("id", "") for m in payload.get("data", []) if m.get("id"))


VARIANTS = [
    ("json+reasoning", {"response_format": {"type": "json_object"}, "reasoning_effort": "off"}),
    ("json", {"response_format": {"type": "json_object"}}),
    ("plain", {}),
]


def generate(base: str, model: str, key: str, term: str, timeout: int) -> dict:
    """Call the endpoint, falling back when the provider rejects extra params."""
    attempts = []
    for name, extra in VARIANTS:
        body = {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": f"Term: {term}"},
            ],
            "temperature": 0.4,
            "max_tokens": 900,
            **extra,
        }
        started = time.time()
        try:
            payload = post_json(f"{base.rstrip('/')}/chat/completions", body, key, timeout)
        except urllib.error.HTTPError as error:
            detail = error.read()[:200].decode(errors="replace")
            attempts.append({"variant": name, "error": f"{error.code} {detail}"})
            if error.code in (400, 422):
                continue
            raise RuntimeError(f"upstream {error.code}: {detail}") from error
        except Exception as error:
            attempts.append({"variant": name, "error": f"{type(error).__name__}"})
            raise
        elapsed = int((time.time() - started) * 1000)
        content = payload["choices"][0]["message"]["content"]
        start, end = content.find("{"), content.rfind("}")
        if start == -1 or end == -1:
            raise ValueError("model returned no JSON object")
        entry = json.loads(content[start:end + 1])
        return {"entry": entry, "ms": elapsed, "variant": name, "attempts": attempts,
                "usage": payload.get("usage", {})}
    raise RuntimeError("no request variant was accepted: "
                       + "; ".join(f"{a['variant']}: {a['error']}" for a in attempts))


def validate(term: str, entry: dict, known: set[str]) -> dict:
    issues: list[dict] = []

    def fail(code: str, detail: str, severity: str = "error") -> None:
        issues.append({"code": code, "detail": detail, "severity": severity})

    def ok(code: str, detail: str) -> None:
        issues.append({"code": code, "detail": detail, "ok": True})

    if not isinstance(entry, dict):
        return {"pass": False, "issues": [{"code": "not-object", "detail": "response is not an object"}]}

    if entry.get("kind") in {"unknown"}:
        fail("kind-unknown", "model marked the term as unknown")
    else:
        ok("json-object", "response is a JSON object")

    head = str(entry.get("headword", "")).strip().lower()
    if term.lower() in head or head in term.lower():
        ok("headword", f"headword “{head}” matches the term")
    else:
        fail("headword-mismatch", f"headword “{head}” does not match “{term}”")

    senses = entry.get("senses") or []
    if 1 <= len(senses) <= 3:
        ok("senses-count", f"{len(senses)} sense(s)")
    else:
        fail("senses-count", f"{len(senses)} senses, expected 1-3")
    for index, sense in enumerate(senses):
        if not (sense.get("pos") and sense.get("zh") and sense.get("en")):
            fail("sense-fields", f"sense {index + 1} is missing pos/zh/en")
        elif not HAN.search(sense["zh"]):
            fail("sense-chinese", f"sense {index + 1} has no Chinese")

    examples = entry.get("examples") or []
    if 3 <= len(examples) <= 5:
        ok("examples-count", f"{len(examples)} examples")
    else:
        fail("examples-count", f"{len(examples)} examples, expected 3-5")
    for index, example in enumerate(examples):
        en = str(example.get("en", ""))
        zh = str(example.get("zh", ""))
        if not en or not zh:
            fail("example-fields", f"example {index + 1} is missing en/zh")
            continue
        if term.lower().split()[-1] not in en.lower():
            fail("example-term", f"example {index + 1} does not use “{term}”")
        if not HAN.search(zh):
            fail("example-chinese", f"example {index + 1} has no Chinese")
        elif LATIN.search(QUOTED.sub("", zh)):
            fail("example-latin", f"example {index + 1} has unquoted English in Chinese")

    for field, low, high, key_field in (
        ("collocations", 2, 6, "en"), ("phrases", 1, 5, "en"),
        ("synonyms", 1, 6, "word"), ("antonyms", 0, 4, "word"), ("family", 0, 5, "word"),
    ):
        items = entry.get(field) or []
        if not (low <= len(items) <= high):
            fail(f"{field}-count", f"{len(items)} {field}, expected {low}-{high}")
            continue
        for item in items:
            value = str(item.get(key_field, "")).strip().lower()
            if not value:
                fail(f"{field}-item", f"{field} entry without “{key_field}”")
            elif key_field == "word" and known and value not in known:
                # Derived family words (serendipity -> serendipitous) are often
                # absent from a headword list even though they are valid English.
                derived = value.startswith(term.lower()[: max(4, len(term) - 2)])
                severity = "warning" if derived or field == "family" else "error"
                fail(f"{field}-unknown", f"“{value}” is not in the dictionary list",
                     severity=severity)
        if items:
            ok(f"{field}-count", f"{len(items)} {field}")

    confidence = entry.get("confidence")
    if isinstance(confidence, (int, float)) and 0 <= confidence <= 1:
        ok("confidence", f"confidence {confidence:.2f}")
    else:
        fail("confidence", "confidence missing or out of range")

    caveat = entry.get("caveat")
    if isinstance(caveat, dict) and "en" in caveat and "zh" in caveat:
        ok("caveat", "bilingual caveat present")
    else:
        fail("caveat", "caveat must have en and zh")

    errors = [item for item in issues if not item.get("ok") and item.get("severity") != "warning"]
    warnings = [item for item in issues if item.get("severity") == "warning"]
    return {"pass": not errors, "issues": issues, "errorCount": len(errors),
            "warningCount": len(warnings)}


class Store:
    def __init__(self, cache_path: Path, config_path: Path) -> None:
        self.cache_path = cache_path
        self.config_path = config_path
        self.cache: dict[str, dict] = json.loads(cache_path.read_text()) if cache_path.exists() else {}
        self.config: dict = json.loads(config_path.read_text()) if config_path.exists() else {}
        self.known: set[str] = set()
        full = Path("/tmp/opencode/ecdict-full.sqlite")
        if full.exists():
            import sqlite3
            connection = sqlite3.connect(f"file:{full}?mode=ro", uri=True)
            self.known = {row[0].lower() for row in connection.execute("select word from entries")}
            connection.close()
        else:
            core = Path("public/data/ecdict-core.json.gz")
            if core.exists():
                with gzip.open(core, "rt", encoding="utf-8") as handle:
                    payload = json.load(handle)
                self.known = {(e.get("word") or "").strip().lower() for e in payload.get("entries", [])}

    def save(self, which: str, data: dict) -> None:
        path = self.cache_path if which == "cache" else self.config_path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=1))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8110)
    parser.add_argument("--timeout", type=int, default=90)
    args = parser.parse_args()

    root = Path("build/ondemand")
    store = Store(root / "cache.json", root / "config.json")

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

        def read_json(self) -> dict:
            length = int(self.headers.get("Content-Length") or 0)
            return json.loads(self.rfile.read(length) or b"{}")

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path in ("/", "/prototype.html"):
                body = (root / "prototype.html").read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if parsed.path in ("/setup", "/setup.html"):
                body = (root / "setup.html").read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if parsed.path == "/api/providers":
                self.send_json(200, {"providers": PROVIDERS})
                return
            if parsed.path == "/api/config":
                cfg = store.config
                self.send_json(200, {"baseUrl": cfg.get("baseUrl", ""), "model": cfg.get("model", ""),
                                     "hasKey": bool(cfg.get("key"))})
                return
            if parsed.path == "/api/cache":
                self.send_json(200, {"terms": sorted(store.cache)})
                return
            if parsed.path == "/api/export":
                rows = [json.dumps({"term": term, **value["entry"]}, ensure_ascii=False)
                        for term, value in sorted(store.cache.items())]
                body = ("\n".join(rows) + "\n").encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="ondemand-entries.jsonl"')
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_error(404)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            try:
                payload = self.read_json()
            except json.JSONDecodeError:
                self.send_json(400, {"error": "bad json"})
                return

            if parsed.path == "/api/models":
                base, key = payload.get("baseUrl", ""), payload.get("key", "")
                if not base or not key:
                    self.send_json(400, {"error": "baseUrl and key required"})
                    return
                try:
                    self.send_json(200, {"models": get_models(base, key)})
                except urllib.error.HTTPError as error:
                    self.send_json(502, {"error": f"models {error.code}: {error.read()[:120].decode(errors='replace')}"})
                except Exception as error:
                    self.send_json(502, {"error": f"{type(error).__name__}: {error}"})
                return

            if parsed.path == "/api/config":
                store.config = {"baseUrl": payload.get("baseUrl", ""),
                                "model": payload.get("model", ""),
                                "key": payload.get("key", "")}
                store.save("config", store.config)
                self.send_json(200, {"saved": True})
                return

            if parsed.path == "/api/test":
                base = payload.get("baseUrl") or store.config.get("baseUrl")
                model = payload.get("model") or store.config.get("model")
                key = payload.get("key") or store.config.get("key")
                term = (payload.get("term") or "serendipity").strip()
                if not (base and model and key):
                    self.send_json(400, {"error": "baseUrl, model and key are required"})
                    return
                try:
                    result = generate(base, model, key, term, args.timeout)
                except Exception as error:
                    self.send_json(502, {"ok": False, "error": f"{type(error).__name__}: {error}"})
                    return
                report = validate(term, result["entry"], store.known)
                self.send_json(200, {
                    "ok": report["pass"], "term": term, "entry": result["entry"],
                    "report": report,
                    "meta": {"ms": result["ms"], "variant": result["variant"],
                             "attempts": result["attempts"], "usage": result["usage"],
                             "model": model},
                })
                return

            if parsed.path == "/api/define":
                base = store.config.get("baseUrl")
                model = store.config.get("model")
                key = store.config.get("key")
                term = " ".join(str(payload.get("term", "")).split()).lower()
                if not term:
                    self.send_json(400, {"error": "term required"})
                    return
                if not (base and model and key):
                    self.send_json(400, {"error": "configure a provider first"})
                    return
                cached = store.cache.get(term)
                if cached and cached.get("entry", {}).get("senses") and cached["entry"].get("examples"):
                    self.send_json(200, {"term": term, "entry": cached["entry"],
                                         "meta": {**cached["meta"], "cached": True, "ms": 0}})
                    return
                try:
                    result = generate(base, model, key, term, args.timeout)
                except Exception as error:
                    self.send_json(502, {"error": f"{type(error).__name__}: {error}"})
                    return
                store.cache[term] = {"entry": result["entry"],
                                     "meta": {"model": model, "ms": result["ms"],
                                              "prompt_tokens": result["usage"].get("prompt_tokens"),
                                              "completion_tokens": result["usage"].get("completion_tokens")}}
                store.save("cache", store.cache)
                self.send_json(200, {"term": term, **store.cache[term], "meta": {**store.cache[term]["meta"], "cached": False}})
                return

            self.send_error(404)

    print(f"setup on http://127.0.0.1:{args.port}/setup.html", flush=True)
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
