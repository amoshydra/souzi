#!/usr/bin/env python3
"""Retain the current web bundle and the most recent previous ones by publish order."""
import json
import os
import re
import sys
import zipfile


def bundle_order(bundle_id, path):
    try:
        with zipfile.ZipFile(path) as archive:
            info = json.loads(archive.read("web-bundle.json").decode("utf-8"))
        if isinstance(info, dict):
            number = info.get("buildNumber")
            if isinstance(number, int) and not isinstance(number, bool) and number > 0:
                return number
    except Exception:
        pass
    match = re.match(r"^web-(\d+)-", bundle_id)
    if match:
        return int(match.group(1))
    return None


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

    # Order existing bundles by their embedded buildNumber (or run number in
    # web-<run>-... ids), never by mtime or lexical id. Index entries that no
    # longer have a zip are ignored; unindexed zips are still considered.
    existing = []
    unknown = []
    for name in os.listdir(bundles_dir):
        if not name.endswith(".zip"):
            continue
        bundle_id = name[:-4]
        if bundle_id == current["bundleId"]:
            continue
        order = bundle_order(bundle_id, os.path.join(bundles_dir, name))
        if order is None:
            unknown.append(bundle_id)
            continue
        existing.append((order, bundle_id))
    if unknown:
        print(
            "warning: dropping bundles with no publish order: " + ", ".join(sorted(unknown)),
            file=sys.stderr,
        )
    existing.sort()
    entries = [
        {"bundleId": bundle_id, "builtAt": ""}
        for _, bundle_id in existing
    ]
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
