import json
from dataclasses import dataclass
from pathlib import Path

Pair = tuple[str, str]


def snapshot_pairs(snapshot: dict) -> set[Pair]:
    pairs: set[Pair] = set()
    for recipe in snapshot.get("recipes", []):
        for variant in recipe.get("variants", []):
            pairs.add((recipe["id"], variant["name"]))
    return pairs


def existing_pairs(path: Path) -> set[Pair]:
    if not path.exists():
        return set()
    return snapshot_pairs(json.loads(path.read_text(encoding="utf-8")))


@dataclass(frozen=True)
class PairDiff:
    added: list[Pair]
    removed: list[Pair]


def diff_pairs(old: set[Pair], new: set[Pair]) -> PairDiff:
    return PairDiff(
        added=sorted(new - old),
        removed=sorted(old - new),
    )
