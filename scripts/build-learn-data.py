"""Derive small, lazy-loaded learning bundles from the prepared public data."""
from collections import Counter, defaultdict
import gzip
from itertools import combinations
import json
from math import fsum, sqrt
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
DATA = SCRIPTS.parent / "public" / "data"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_bundle(name, payload, budget):
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path = DATA / "learn" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    print(f"{name}: {len(raw)} bytes raw, {len(gzip.compress(raw, mtime=0))} bytes gzip")
    if len(raw) >= budget:
        print(f"Warning: {name} exceeds the {budget}-byte target")


def phonetic_families(index, exact):
    readings = {char: {r.replace("-", "").replace(".", "") for r in item["o"]} - {""}
                for char, item in index.items()}
    families = []
    for component, members in exact.items():
        if not 3 <= len(members) <= 45:
            continue
        counts = Counter(r for char in members for r in readings[char])
        if not counts:
            continue
        on = min(counts, key=lambda r: (-counts[r], r))
        count = counts[on]
        if count >= 3 and count / len(members) >= 0.6:
            # Keep the original order within both the matching and exception groups.
            ordered = sorted(members, key=lambda char: on not in readings[char])
            families.append([component, on, "".join(ordered), count])
    return sorted(families, key=lambda row: (-row[3], -row[3] / len(row[2]), row[0]))


def similar_data(index, components, curated):
    pairs = defaultdict(list)
    overrides = {}
    for a, b, *diff in curated:
        if a not in index or b not in index or a == b or b in pairs[a]:
            raise ValueError(f"Invalid or duplicate pair: {a!a}, {b!a}")
        pairs[a].append(b)
        pairs[b].append(a)
        if diff:
            if len(diff) != 2:
                raise ValueError(f"Expected two stroke lists for {a!a}, {b!a}")
            for char, ids in zip((a, b), diff):
                if not all(type(s) is int and 1 <= s <= index[char]["n"] for s in ids):
                    raise ValueError(f"Invalid stroke for {char!a}: {ids}")
            overrides[f"{a}|{b}"] = diff

    # Disjoint sets score at most 0.25, so only compare pairs sharing a component.
    by_component = defaultdict(list)
    for char in index:
        for component in components[char]:
            by_component[component].append(char)
    weights = {key: 1 / sqrt(len(chars)) for key, chars in by_component.items()}
    candidates = {pair for chars in by_component.values() for pair in combinations(chars, 2)}
    scores = defaultdict(list)
    for a, b in candidates:
        left, right = components[a], components[b]
        shared = fsum(weights[key] for key in left & right)
        union = fsum(weights[key] for key in left | right)
        score = shared / union
        if len(left - right) <= 1 and len(right - left) <= 1:
            score += 0.25
        score -= 0.04 * abs(index[a]["n"] - index[b]["n"])
        if score > 0.25:
            scores[a].append((-score, b))
            scores[b].append((-score, a))

    result = {}
    for char in index:
        neighbors = pairs[char]
        if len(neighbors) > 6:
            raise ValueError(f"Too many curated pairs for {char!a}")
        for _, other in sorted(scores[char]):
            if len(neighbors) == 6:
                break
            if other not in neighbors:
                neighbors.append(other)
        if neighbors:
            result[char] = "".join(neighbors)
    return {"pairs": result, "overrides": overrides}


def build_learn_data():
    index = {item["k"]: item for item in read_json(DATA / "index.json")["kanji"]}
    exact = read_json(DATA / "components-meta.json")["exact"]
    components = {}
    for path in sorted((DATA / "chunks").glob("*.json")):
        for char, detail in read_json(path).items():
            components[char] = {c["id"] for c in detail["chips"] if c["id"] != "extra"}
    curated = read_json(SCRIPTS / "confusables-overrides.json")["pairs"]
    families = phonetic_families(index, exact)
    similar = similar_data(index, components, curated)
    write_bundle("families.json", families, 5000)
    write_bundle("similar.json", similar, 40000)
    pairs = similar["pairs"]
    distinct = {frozenset((a, b)) for a in pairs for b in pairs[a]}
    print(f"{len(families)} families, {len(pairs)} kanji with {sum(map(len, pairs.values()))} "
          f"links ({len(distinct)} distinct pairs, {len(curated)} curated, "
          f"{len(similar['overrides'])} stroke overrides)")


if __name__ == "__main__":
    build_learn_data()
