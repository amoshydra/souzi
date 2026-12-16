#!/usr/bin/env python3
"""Retain the current web bundle and the most recent previous ones by publish order."""
import json
import os
import sys


def main():
    if len(sys.argv) != 5:
        raise SystemExit(
            "usage: prune-web-bundles.py <bundles_dir> <index_json> <latest_json> <keep>"
        )
    bundles_dir, index_path, latest_path, keep_raw = sys.argv[1:]
    keep = max(1, int(keep_raw))
    latest = json.load(open(latest_path, encoding="utf-8"))
    current = {
        "bundleId": latest["bundleId"],
        "builtAt": latest.get("builtAt", ""),
    }
    current_file = os.path.join(bundles_dir, current["bundleId"] + ".zip")
    if not os.path.isfile(current_file):
        raise SystemExit(f"latest bundle missing: {current_file}")

    entries = []
    if os.path.isfile(index_path):
        try:
            loaded = json.load(open(index_path, encoding="utf-8"))
            if isinstance(loaded, list):
                entries = [
                    e
                    for e in loaded
                    if isinstance(e, dict) and isinstance(e.get("bundleId"), str)
                ]
        except (OSError, ValueError):
            entries = []

    if not entries:
        # Missing or corrupt index (e.g. first deploy after adding it): seed
        # from the bundles already on disk so older clients are not broken.
        existing = []
        for name in os.listdir(bundles_dir):
            if not name.endswith(".zip"):
                continue
            path = os.path.join(bundles_dir, name)
            existing.append((os.path.getmtime(path), name[:-4]))
        existing.sort()
        entries = [
            {"bundleId": bundle_id, "builtAt": ""}
            for _, bundle_id in existing
        ]

    entries = [e for e in entries if e["bundleId"] != current["bundleId"]]
    entries.append(current)
    entries = entries[-keep:]

    keep_ids = {e["bundleId"] for e in entries}
    for name in os.listdir(bundles_dir):
        if not name.endswith(".zip"):
            continue
        bundle_id = name[:-4]
        if bundle_id not in keep_ids:
            os.remove(os.path.join(bundles_dir, name))

    entries = [
        e
        for e in entries
        if os.path.isfile(os.path.join(bundles_dir, e["bundleId"] + ".zip"))
    ]
    os.makedirs(os.path.dirname(index_path), exist_ok=True)
    with open(index_path, "w", encoding="utf-8") as handle:
        json.dump(entries, handle, indent=2)
        handle.write("\n")
    print("kept bundles:", ", ".join(e["bundleId"] for e in entries))


if __name__ == "__main__":
    main()
