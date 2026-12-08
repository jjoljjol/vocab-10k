#!/usr/bin/env python3
"""Build the Vocab 10K deck files, manifest and lookup index.

Word decks are derived from the open `en-ko-core` pack (dasi-public, CC BY-SA 4.0,
examples from Tatoeba CC BY 2.0 FR). Idiom and pattern decks come from the
hand-written TSV files in sources/idioms and sources/patterns.

Usage:
    python3 scripts/build_data.py --words /path/to/en-ko-core/words.jsonl \
        --attribution /path/to/en-ko-core/attribution.tsv
"""
from __future__ import annotations

import argparse
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

POS_KO = {
    "noun": "명사",
    "verb": "동사",
    "adjective": "형용사",
    "adverb": "부사",
    "preposition": "전치사",
    "conjunction": "접속사",
    "pronoun": "대명사",
    "determiner": "한정사",
    "interjection": "감탄사",
    "numeral": "수사",
    "article": "관사",
    "auxiliary": "조동사",
}

# Function words that would waste a slot in a 10,000 word deck.
TRIVIAL = set(
    """
    a an the of and or but so to in on at by for with from as if is am are was were be
    been being do does did have has had will would can could shall should may might must
    i you he she it we they me him her us them my your his its our their this that these
    those not no yes there here than then too very just also
    """.split()
)

# Keep the public decks free of slurs and hard profanity.
BLOCKED = set(
    """
    nigger faggot retard cunt whore slut bitch fuck shit piss crap dick cock pussy bastard
    asshole arsehole bollocks twat wanker prick
    """.split()
)

WORD_DECKS = [
    ("d01", "초등 기초", "처음 시작하는 가장 흔한 기초 단어", 700,
     lambda r: "elementary" in r["tracks"]),
    ("d02", "중학 필수", "중학교 영어의 뼈대가 되는 필수 단어", 950,
     lambda r: "middle" in r["tracks"]),
    ("d03", "수능 기본", "수능·모의고사에 자주 나오는 기본 어휘", 1000,
     lambda r: "csat" in r["tracks"] and r["level"] <= 4),
    ("d04", "수능 심화", "수능 고난도·빈출 어휘", 1000,
     lambda r: "csat" in r["tracks"]),
    ("d05", "토익·비즈니스", "토익과 실무 비즈니스 어휘", 1000,
     lambda r: "toeic" in r["tracks"]),
    ("d06", "토플·학술", "토플·학술 논문의 핵심 어휘", 1000,
     lambda r: "toefl" in r["tracks"]),
    ("d07", "GRE·고급", "GRE·고급 독해 어휘", 1000,
     lambda r: "gre" in r["tracks"]),
    ("d08", "시사·일반", "뉴스·일상에서 만나는 폭넓은 어휘", 950,
     lambda r: True),
]

AUTHORED_DECKS = [
    ("d09", "숙어·구동사 1", "get·take·put 등 핵심 구동사와 숙어", "idiom", "idioms"),
    ("d10", "숙어·구동사 2", "관용 표현과 실전 숙어", "idiom", "idioms"),
    ("d11", "구문·패턴 1", "회화에서 바로 쓰는 문장 패턴", "pattern", "patterns"),
    ("d12", "구문·패턴 2", "독해·작문에 쓰이는 구문 패턴", "pattern", "patterns"),
]

HEADWORD_RE = re.compile(r"^[a-z][a-z'\-]*$")


def norm(text: str) -> str:
    """Normalisation used for duplicate checks in the app (also here)."""
    text = unicodedata.normalize("NFKC", text or "").strip().lower()
    return re.sub(r"\s+", " ", text)


def clean_ko(raw: str) -> str:
    raw = re.sub(r"\s+", " ", (raw or "").strip())
    raw = re.sub(r"\s*/\s*", " / ", raw)
    return raw


def word_ko(entry: dict) -> str:
    parts = []
    for sense in entry["senses"][:2]:
        glosses = [g.strip() for g in sense.get("gloss", []) if g.strip()]
        if glosses:
            parts.append(", ".join(glosses[:3]))
    out = " / ".join(parts)
    if len(out) > 58:
        out = out[:55].rstrip(" ,/") + "…"
    return out


def word_examples(entry: dict) -> tuple[str, str]:
    for sense in entry["senses"]:
        for ex in sense.get("examples", []):
            target = (ex.get("target") or "").strip()
            source = (ex.get("source") or "").strip()
            if target and source:
                return target, source
    return "", ""


def load_words(path: Path) -> list[dict]:
    rows = []
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def build_word_items(rows: list[dict]) -> tuple[dict[str, list[dict]], dict[str, str]]:
    """Assign each source word to the first deck that wants it."""
    candidates = []
    for r in rows:
        head = r["headword"]
        if not HEADWORD_RE.match(head):
            continue
        if head in TRIVIAL or head in BLOCKED:
            continue
        ex, ex_ko = word_examples(r)
        ko = word_ko(r)
        if not (ko and ex and ex_ko):
            continue
        candidates.append(
            {
                "src_id": r["id"],
                "en": head,
                "pos": POS_KO.get(r["pos"], r["pos"]),
                "ko": ko,
                "ex": ex,
                "ex_ko": ex_ko,
                "level": r.get("level", 0),
                "_row": r,
            }
        )
    # frequency order: the source pack is sorted by frequency already
    candidates.sort(key=lambda x: x["src_id"])

    # Words that belong to a narrow track (elementary, middle, TOEIC, GRE) are
    # picked before the broad CSAT decks, otherwise those decks would starve.
    pick_order = ["d01", "d02", "d05", "d07", "d06", "d03", "d04", "d08"]
    spec = {d[0]: d for d in WORD_DECKS}
    decks: dict[str, list[dict]] = {}
    used: set[str] = set()
    for deck_id in pick_order:
        _id, _name, _desc, target, match = spec[deck_id]
        picked = []
        for c in candidates:
            if len(picked) >= target:
                break
            if c["en"] in used:
                continue
            if match(c["_row"]):
                picked.append(c)
                used.add(c["en"])
        decks[deck_id] = picked
    credits = {c["en"]: c["src_id"] for c in candidates if c["en"] in used}
    return decks, credits


def load_authored(paths: list[Path], default_pos: str) -> list[dict]:
    items = []
    for path in paths:
        if not path.exists():
            continue
        for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            line = line.rstrip("\n")
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            parts = [p.strip() for p in line.split("\t")]
            if len(parts) == 4:
                en, ko, ex, ex_ko = parts
                pos = default_pos
            elif len(parts) >= 5:
                en, ko, pos, ex, ex_ko = parts[:5]
            else:
                raise SystemExit(f"{path}:{lineno}: expected 4-5 tab fields, got {len(parts)}")
            if not (en and ko and ex and ex_ko):
                raise SystemExit(f"{path}:{lineno}: empty field in {parts!r}")
            items.append({"en": en, "ko": clean_ko(ko), "pos": pos, "ex": ex, "ex_ko": ex_ko})
    return items


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--words", required=True, type=Path)
    ap.add_argument("--attribution", type=Path)
    args = ap.parse_args()

    DATA.mkdir(exist_ok=True)
    word_decks, credits = build_word_items(load_words(args.words))

    deck_meta = []
    all_items: dict[str, list[dict]] = {}
    for deck_id, name, desc, target, _match in WORD_DECKS:
        items = word_decks[deck_id]
        if len(items) < target:
            raise SystemExit(f"{deck_id}: only {len(items)} words (need {target})")
        for i, item in enumerate(items):
            item["id"] = f"{deck_id}-{i + 1:04d}"
            item["type"] = "word"
            item["deck"] = deck_id
        deck_meta.append(
            {"id": deck_id, "name": name, "desc": desc, "type": "word",
             "file": f"data/deck_{deck_id}.json", "count": len(items)}
        )
        all_items[deck_id] = items

    for deck_id, name, desc, kind, folder in AUTHORED_DECKS:
        paths = sorted((ROOT / "sources" / folder).glob(f"{deck_id}_*.tsv"))
        items = load_authored(paths, "숙어" if kind == "idiom" else "구문")
        if not items:
            print(f"[skip] {deck_id}: no authored source yet")
            continue
        for i, item in enumerate(items):
            item["id"] = f"{deck_id}-{i + 1:04d}"
            item["type"] = kind
            item["deck"] = deck_id
        deck_meta.append(
            {"id": deck_id, "name": name, "desc": desc, "type": kind,
             "file": f"data/deck_{deck_id}.json", "count": len(items)}
        )
        all_items[deck_id] = items

    # ---- duplicate check -------------------------------------------------
    seen: dict[str, str] = {}
    dupes = []
    for deck_id, items in all_items.items():
        for item in items:
            key = norm(item["en"])
            if key in seen:
                dupes.append((key, seen[key], item["id"]))
            else:
                seen[key] = item["id"]
    if dupes:
        for d in dupes[:20]:
            print("dup:", d)
        raise SystemExit(f"{len(dupes)} duplicate headwords")

    total = sum(len(v) for v in all_items.values())
    print(f"total items: {total}")

    # ---- write deck files ------------------------------------------------
    index = []
    for deck_id, items in all_items.items():
        payload = {
            "deck": deck_id,
            "count": len(items),
            "items": [
                {k: it[k] for k in ("id", "type", "deck", "en", "pos", "ko", "ex", "ex_ko")}
                for it in items
            ],
        }
        (DATA / f"deck_{deck_id}.json").write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
        for i, it in enumerate(items):
            index.append([norm(it["en"]), it["en"], it["ko"], deck_id, i])

    index.sort(key=lambda row: row[0])
    (DATA / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    manifest = {
        "version": 1,
        "total": total,
        "decks": deck_meta,
    }
    (DATA / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8"
    )

    # ---- credits ---------------------------------------------------------
    if args.attribution and args.attribution.exists():
        wanted = {credits[en] for en in credits}
        lines = ["wordId\texample\tlicense\ttargetUrl\ttargetUser\tsourceUrl\tsourceUser"]
        with args.attribution.open(encoding="utf-8") as fh:
            next(fh, None)
            for line in fh:
                if line.split("\t", 1)[0] in wanted:
                    lines.append(line.rstrip("\n"))
        (DATA / "credits.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"credits rows: {len(lines) - 1}")

    print("decks:", {d["id"]: d["count"] for d in deck_meta})


if __name__ == "__main__":
    main()
