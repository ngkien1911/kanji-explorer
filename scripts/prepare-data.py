"""Prepare optimized static data bundles for Kanji Explorer Web (Astro + Svelte 5).

Reads directly from ../ui-preference/kanji-explorer/data and ../ui-preference/kanji-explorer/sources/v35-data
(v35-data is the preserved snapshot of the former v35/data folder)
without modifying any upstream or MVP v43 files.

Outputs:
  public/data/index.json            Compact index of 2,383 kanji + 214 radicals + meta
  public/data/components-meta.json  Component reverse index, labels, and base64 WaniKani SVG images
  public/data/lex-search.json       10,425 vocab records for lazy Meaning search
  public/data/chunks/00..3f.json    64 deterministic chunks (codePoint & 63) for kanji drawer lazy-load
  src/data/ssg.json                 Build-time dataset for static SEO pages (/kanji, /jlpt, /wanikani, /lop, /bo-thu)
  public/notices/*.md|txt           Attribution and license files copied verbatim
"""
from __future__ import annotations

import base64
import gzip
import json
import shutil
from pathlib import Path

PROJECT = Path(__file__).resolve().parent.parent
SRC_ROOT = PROJECT.parent / "ui-preference" / "kanji-explorer"
DATA = SRC_ROOT / "data"
V35 = SRC_ROOT / "sources" / "v35-data"

OUT_PUB = PROJECT / "public" / "data"
OUT_CHUNKS = OUT_PUB / "chunks"
OUT_NOTICES = PROJECT / "public" / "notices"
OUT_SSG = PROJECT / "src" / "data"

TAG_RULES = [
    ("sK", "Tra cứu"),
    ("arch", "Cổ"),
    ("obs", "Cổ"),
    ("dated", "Cũ"),
    ("hist", "Lịch sử"),
    ("rare", "Hiếm"),
    ("rK", "Hiếm"),
    ("uk", "Thường viết kana"),
]


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, obj) -> tuple[int, int]:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path.write_bytes(raw)
    gz = len(gzip.compress(raw, compresslevel=6))
    return len(raw), gz


def main() -> None:
    kanji = read_json(DATA / "kanji.json")
    vocab = read_json(DATA / "vocabulary.json")
    examples = read_json(DATA / "examples.json")
    builder_components = read_json(DATA / "components.json")
    builder_strokes = read_json(DATA / "strokes.json")
    names = read_json(DATA / "name_examples.json")
    radicals_raw = read_json(DATA / "radicals.json")
    coverage = read_json(DATA / "coverage.json")

    forms = read_json(V35 / "components.json")
    strokes = read_json(V35 / "strokes.json")
    comp_index = read_json(V35 / "component-index.json")
    catalog = read_json(V35 / "radicals.json")

    assert len(kanji) == coverage["total"]["kanji"] == 2383
    assert len(vocab) == coverage["total"]["vocab"]

    # 1. Build compact vocab list for lazy Meaning search + fast inline tuples for chunks/SSG
    lex = []
    vocab_idx: dict[str, int] = {}
    for key, v in vocab.items():
        vi = v["vi"]
        tags = set(v.get("usage", []))
        tag = next((label for t, label in TAG_RULES if t in tags), "")
        vocab_idx[key] = len(lex)
        lex.append([
            v["word"],
            v["reading"],
            vi["meaning_short"] if vi else next(iter(v["meanings_en"]), ""),
            bool(vi),
            v["level"],
            tag,
            vi["meanings"][1:] if vi else [],
        ])

    # 2. Component metadata (exact reverse index, labels, base64 SVG symbols)
    images = {}
    for uid, a in catalog.items():
        if a.get("image"):
            svg_bytes = (V35 / a["image"]).read_bytes()
            images[uid] = "data:image/svg+xml;base64," + base64.b64encode(svg_bytes).decode("ascii")

    exact = {uid: "".join(kanji[i]["character"] for i in group) for uid, group in comp_index.items() if group}
    labels = {uid: [a["character"], a["name"]] for uid, a in catalog.items()}
    comp_meta = {"exact": exact, "labels": labels, "images": images}

    # 3. Build index records, 64 chunks, and SSG payloads
    index_records = []
    chunks: dict[str, dict] = {f"{i:02x}": {} for i in range(64)}
    ssg_kanji = []

    for key, k in kanji.items():
        c = k["character"]
        vi = k["vi"] or {}
        hv = vi.get("hanviet", {})
        form = forms[key]
        paths = strokes[key]["paths"]
        assert len(paths) == k["strokes"] and form["character"] == c

        chips = []
        for a in form["components"]:
            uid = str(a["id"])
            assert key in comp_index[uid], f"{key} missing in component-index[{uid}]"
            chips.append({
                "id": uid,
                "name": a["character"] or a["name"],
                "title": a["name"],
                "ids": a.get("highlight_ids", a["stroke_ids"]),
                "segments": a.get("segments", []),
            })
        if form.get("extra_ids"):
            chips.append({
                "id": "extra",
                "name": "Nét khác",
                "title": "Nét ngoài nhóm WaniKani",
                "ids": form["extra_ids"],
                "segments": [],
            })

        alt_radical = None
        radical_info = builder_components[key]["radical"]
        if radical_info["method"] == "alternate":
            assert paths == builder_strokes[key]["paths"], f"Stroke alignment changed for {c}"
            matches = [
                chip for chip in chips
                if chip["name"] == radical_info["form"]
                and chip["ids"] == radical_info["stroke_ids"]
                and not chip["segments"]
            ]
            assert len(matches) == 1, f"Alternate radical missing for {c}"
            alt_radical = {"id": matches[0]["id"], "symbol": radical_info["highlight_radical"]}

        picks = [x["vocab_id"] for x in examples[key]["vi"]]

        def rank(vid: str):
            v = vocab[vid]
            lv = v["level"]
            return (
                vid not in picks,
                picks.index(vid) if vid in picks else 0,
                not v["vi"],
                bool(lex[vocab_idx[vid]][5]),
                lv is None,
                -int(lv[1]) if lv else 0,
                not v.get("common"),
                len(v["word"]),
                v["word"],
            )

        words_chunk = []
        words_ssg = []
        for vid in sorted(k["vocabulary_ids"], key=rank):
            links = [lnk for lnk in vocab[vid]["links"] if lnk["kanji_id"] == key]
            kinds = [
                lnk["kind"] or (lnk["method"] if lnk["method"] in ("whole_word", "reading_group") else None)
                for lnk in links
            ]
            kind = kinds[0] if len(set(kinds)) == 1 else kinds
            idx = vocab_idx[vid]
            row = lex[idx]
            # Inline compact tuple [idx, kind, word, reading, shortMeaning, viFlag, tag]
            # so opening drawer works instantaneously in 1 chunk request without downloading lex-search.json!
            words_chunk.append([idx, kind, row[0], row[1], row[2], row[3], row[5]])
            words_ssg.append({
                "word": row[0],
                "reading": row[1],
                "meaning": row[2],
                "vi": row[3],
                "level": row[4],
                "tag": row[5],
                "kind": kind if isinstance(kind, str) else "mixed",
            })

        name_list = [[x["word"], x["reading"]] for x in names.get(key, [])]

        vi_meanings = vi.get("meanings", [])
        primary_hv = hv.get("primary") or ""
        index_en = (
            k["meanings_en"]
            if not vi_meanings
            else (["(kokuji)"] if (not primary_hv and "(kokuji)" in k["meanings_en"]) else [])
        )

        rec = {
            "id": key,
            "k": c,
            "h": primary_hv,
            "alt": hv.get("alternatives", []),
            "vi": vi_meanings,
            "en": index_en,
            "l": int(k["level"][1]),
            "w": k.get("wk_level"),
            "g": k.get("grade"),
            "n": k["strokes"],
            "r": k.get("freq"),
            "rad": k["radical"],
            "rn": k["radical_number"],
            "o": k["readings"]["on"],
            "u": k["readings"]["kun"],
        }
        index_records.append(rec)

        bucket = f"{ord(c) & 63:02x}"
        chunks[bucket][c] = {
            "paths": paths,
            "chips": chips,
            "alternateRadical": alt_radical,
            "words": words_chunk,
            "names": name_list,
        }

        ssg_kanji.append({
            **rec,
            "en": k["meanings_en"],
            "paths": paths,
            "chips": chips,
            "alternateRadical": alt_radical,
            "words": words_ssg,
            "wordCount": len(words_chunk),
            "names": name_list,
            "sameRadical": [
                kanji[uid]["character"]
                for uid in radicals_raw[str(k["radical_number"])]["kanji_ids"]
                if uid != key
            ][:36],
        })

    # 4. Radicals catalog (214 Kangxi radicals)
    radicals_list = []
    for num_str, r in sorted(radicals_raw.items(), key=lambda kv: int(kv[0])):
        radicals_list.append({
            "number": r["number"],
            "character": r["character"],
            "hanviet": r["hanviet"],
            "meaning": r.get("meaning", ""),
            "strokes": r["strokes"],
            "variants": r.get("variants", []),
            "total": len(r["kanji_ids"]),
            "chars": [kanji[uid]["character"] for uid in r["kanji_ids"]],
        })

    # Check clean directory for chunks
    if OUT_CHUNKS.exists():
        shutil.rmtree(OUT_CHUNKS)
    OUT_CHUNKS.mkdir(parents=True, exist_ok=True)

    level_counts = {
        f"N{lv}": sum(1 for r in index_records if r["l"] == lv)
        for lv in (5, 4, 3, 2, 1)
    }

    # Pre-sort to match sortByScale(a, b, 'jlpt') so the client skips sorting on initial load.
    index_records.sort(key=lambda r: (-r["l"], r["r"] or 9999))

    index_payload = {
        "meta": {
            "totalKanji": len(index_records),
            "totalVocab": len(lex),
            "levels": level_counts,
            "versions": {
                "openjlpt": coverage["versions"]["openjlpt"],
                "kanjiLevelOverrides": coverage["versions"].get("kanji_level_overrides", 0),
                "wanikaniMatched": coverage["versions"].get("wanikani_levels", {}).get("matched", 0),
            },
        },
        "kanji": index_records,
    }

    idx_raw, idx_gz = write_json(OUT_PUB / "index.json", index_payload)
    cm_raw, cm_gz = write_json(OUT_PUB / "components-meta.json", comp_meta)
    lx_raw, lx_gz = write_json(OUT_PUB / "lex-search.json", lex)

    chunk_sizes = []
    for bucket, data in sorted(chunks.items()):
        c_raw, c_gz = write_json(OUT_CHUNKS / f"{bucket}.json", data)
        chunk_sizes.append((c_raw, c_gz))

    ssg_payload = {
        "meta": index_payload["meta"],
        "kanji": ssg_kanji,
        "radicals": radicals_list,
    }
    ssg_raw, ssg_gz = write_json(OUT_SSG / "ssg.json", ssg_payload)

    # Copy license & attribution files to public/notices
    OUT_NOTICES.mkdir(parents=True, exist_ok=True)
    for fname in ("LICENSE", "NOTICE.md", "DICTIONARY-NOTICE.md", "KANJIVG-NOTICE.md", "UNICODE-LICENSE.txt"):
        shutil.copyfile(DATA / fname, OUT_NOTICES / fname)

    avg_chunk_gz = sum(gz for _, gz in chunk_sizes) / len(chunk_sizes)
    max_chunk_gz = max(gz for _, gz in chunk_sizes)
    print(f"index.json           : {idx_raw/1024:.1f} KB raw | {idx_gz/1024:.1f} KB gzip")
    print(f"components-meta.json : {cm_raw/1024:.1f} KB raw | {cm_gz/1024:.1f} KB gzip")
    print(f"lex-search.json      : {lx_raw/1024:.1f} KB raw | {lx_gz/1024:.1f} KB gzip")
    print(f"64 chunks            : avg {avg_chunk_gz/1024:.1f} KB gzip | max {max_chunk_gz/1024:.1f} KB gzip")
    print(f"src/data/ssg.json    : {ssg_raw/1024:.1f} KB raw | {ssg_gz/1024:.1f} KB gzip")
    print(f"Total kanji: {len(index_records)} | Total vocab: {len(lex)} | Levels: {level_counts}")

    from importlib import import_module
    import_module("build-learn-data").build_learn_data()


if __name__ == "__main__":
    main()
