#!/usr/bin/env python3
"""Validate the Vocab 10K data files.

Checks
  * exactly N items in total (default 10,000), manifest and deck files agree
  * no duplicate English headwords (case/space insensitive)
  * no empty fields, no invalid JSON
  * index.json matches the deck files

Usage:
    python3 scripts/validate_data.py [--expected 10000]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
FIELDS = ("id", "type", "deck", "en", "pos", "ko", "ex", "ex_ko")
TYPES = {"word", "idiom", "pattern"}


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", text or "").strip().lower())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--expected", type=int, default=10000)
    args = ap.parse_args()

    errors: list[str] = []
    manifest_path = DATA / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"[FAIL] manifest.json: {exc}")
        return 1

    total = 0
    seen_en: dict[str, str] = {}
    seen_id: dict[str, str] = {}
    deck_by_id: dict[str, list[dict]] = {}
    per_type: dict[str, int] = {}

    for meta in manifest.get("decks", []):
        path = ROOT / meta["file"]
        if not path.exists():
            errors.append(f"{meta['id']}: file missing ({meta['file']})")
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"{meta['id']}: JSON error {exc}")
            continue
        items = payload.get("items", [])
        if len(items) != meta["count"]:
            errors.append(f"{meta['id']}: {len(items)} items but manifest says {meta['count']}")
        if payload.get("deck") != meta["id"]:
            errors.append(f"{meta['id']}: deck field mismatch ({payload.get('deck')})")
        deck_by_id[meta["id"]] = items
        for item in items:
            total += 1
            for field in FIELDS:
                if not isinstance(item.get(field), str) or not item.get(field).strip():
                    errors.append(f"{item.get('id', '?')}: empty field {field}")
            if item.get("type") not in TYPES:
                errors.append(f"{item.get('id')}: bad type {item.get('type')}")
            if item.get("deck") != meta["id"]:
                errors.append(f"{item.get('id')}: deck mismatch")
            key = norm(item.get("en", ""))
            if key in seen_en:
                errors.append(f"duplicate en: {item.get('en')} ({seen_en[key]} / {item.get('id')})")
            else:
                seen_en[key] = item.get("id", "?")
            if item.get("id") in seen_id:
                errors.append(f"duplicate id: {item.get('id')}")
            seen_id[item.get("id", "?")] = meta["id"]
            per_type[item.get("type", "?")] = per_type.get(item.get("type", "?"), 0) + 1

    if manifest.get("total") != total:
        errors.append(f"manifest total {manifest.get('total')} != counted {total}")
    if total != args.expected:
        errors.append(f"total {total} != expected {args.expected}")

    # index.json
    index_errors = 0
    try:
        index = json.loads((DATA / "index.json").read_text(encoding="utf-8"))
        if len(index) != total:
            errors.append(f"index.json has {len(index)} rows, expected {total}")
        for row in index:
            if not isinstance(row, list) or len(row) != 5:
                index_errors += 1
                continue
            deck_id, idx = row[3], row[4]
            items = deck_by_id.get(deck_id)
            if not items or idx >= len(items):
                index_errors += 1
                continue
            if norm(items[idx]["en"]) != row[0]:
                index_errors += 1
        if index_errors:
            errors.append(f"index.json: {index_errors} rows do not match deck data")
    except Exception as exc:  # noqa: BLE001
        errors.append(f"index.json: {exc}")

    print(f"decks: {len(manifest.get('decks', []))}")
    for meta in manifest.get("decks", []):
        print(f"  {meta['id']:>4} {meta['name']:<14} {meta['count']:>5}  ({meta['type']})")
    print(f"total items: {total}")
    print(f"by type: {per_type}")
    print(f"unique headwords: {len(seen_en)}")
    print(f"empty fields: 0" if not any("empty field" in e for e in errors) else "empty fields: found")

    if errors:
        print(f"\n[FAIL] {len(errors)} problem(s)")
        for err in errors[:40]:
            print("  -", err)
        return 1

    print("\n[OK] total, duplicates, empty fields, JSON and index all valid")
    return 0


if __name__ == "__main__":
    sys.exit(main())
