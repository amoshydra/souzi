#!/usr/bin/env python3
"""Serve the example-review viewer with paged, searchable access.

The JSONL grows while generation runs, so the file is re-read incrementally
(only the bytes appended since the last request) and the UI asks for one page
at a time instead of rendering tens of thousands of cards.

Usage:
    python3 scripts/examples-viewer.py --dir build/llm-examples --port 8099
"""

from __future__ import annotations

import argparse
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

TARGET = 23558


class Store:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.rows: list[dict] = []
        self.offset = 0
        self.buffer = b""
        self.tokens_in = 0
        self.tokens_out = 0
        self.lock = threading.Lock()

    def refresh(self) -> None:
        with self.lock:
            try:
                size = self.path.stat().st_size
            except FileNotFoundError:
                return
            if size < self.offset:
                self.rows = []
                self.offset = 0
                self.buffer = b""
                self.tokens_in = self.tokens_out = 0
            if size == self.offset:
                return
            with self.path.open("rb") as handle:
                handle.seek(self.offset)
                chunk = handle.read(size - self.offset)
            self.offset = size
            data = self.buffer + chunk
            lines = data.split(b"\n")
            self.buffer = lines.pop()
            for raw in lines:
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    item = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                examples = item.get("examples") or []
                row = {
                    "word": item.get("word", ""),
                    "pos": item.get("pos", ""),
                    "gloss": item.get("gloss", ""),
                    "examples": examples,
                }
                row["hay"] = " ".join(
                    [row["word"], row["gloss"]]
                    + [e.get("en", "") + " " + e.get("zh", "") for e in examples]
                ).lower()
                self.rows.append(row)
                self.tokens_in += item.get("prompt_tokens") or 0
                self.tokens_out += item.get("completion_tokens") or 0

    def search(self, query: str) -> list[dict]:
        if not query:
            return self.rows
        needle = query.lower()
        return [row for row in self.rows if needle in row["hay"]]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dir", default="build/llm-examples")
    parser.add_argument("--file", default="examples-gen-v1.jsonl")
    parser.add_argument("--port", type=int, default=8099)
    args = parser.parse_args()

    root = Path(args.dir)
    store = Store(root / args.file)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args) -> None:  # keep the terminal quiet
            pass

        def send_json(self, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            params = parse_qs(parsed.query)
            if parsed.path in ("/", "/viewer.html"):
                self.serve_viewer()
                return
            if parsed.path == "/api/meta":
                store.refresh()
                self.send_json({
                    "words": len(store.rows),
                    "sentences": sum(len(r["examples"]) for r in store.rows),
                    "target": TARGET,
                    "tokens_in": store.tokens_in,
                    "tokens_out": store.tokens_out,
                    "last": store.rows[-1]["word"] if store.rows else None,
                })
                return
            if parsed.path == "/api/words":
                store.refresh()
                query = (params.get("q") or [""])[0].strip()
                page = max(1, int((params.get("page") or ["1"])[0]))
                size = min(200, max(1, int((params.get("size") or ["25"])[0])))
                only = (params.get("words") or [""])[0]
                rows = store.search(query)
                if only:
                    wanted = set(only.split(","))
                    rows = [row for row in rows if row["word"] in wanted]
                pages = max(1, (len(rows) + size - 1) // size)
                page = min(page, pages)
                start = (page - 1) * size
                items = [
                    {key: value for key, value in row.items() if key != "hay"}
                    for row in rows[start:start + size]
                ]
                self.send_json({"total": len(rows), "page": page, "pages": pages,
                                "size": size, "items": items})
                return
            self.send_error(404)

        def serve_viewer(self) -> None:
            path = root / "viewer.html"
            try:
                body = path.read_bytes()
            except FileNotFoundError:
                self.send_error(404, "viewer.html missing")
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    store.refresh()
    print(f"viewer on http://127.0.0.1:{args.port}/viewer.html "
          f"({len(store.rows)} words loaded)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
