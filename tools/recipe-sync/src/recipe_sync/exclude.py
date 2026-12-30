from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import yaml


class StaleEntryError(ValueError):
    pass


@dataclass(frozen=True)
class ExcludeEntry:
    path: str
    variant: str | None
    reason: str


def _require_str(row: dict, field: str) -> str:
    value = row.get(field)
    if not isinstance(value, str):
        raise ValueError(f"exclude.yaml row missing string field '{field}': {row!r}")
    return value


def load_exclude(path: Path) -> list[ExcludeEntry]:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    rows = (data or {}).get("exclude") or []
    entries = []
    for row in rows:
        entries.append(
            ExcludeEntry(
                path=_require_str(row, "path"),
                variant=row.get("variant"),
                reason=_require_str(row, "reason"),
            )
        )
    return entries


def manual_reason(entries: Sequence[ExcludeEntry], rel_path: str, variant: str) -> str | None:
    for entry in entries:
        if entry.path == rel_path and (entry.variant is None or entry.variant == variant):
            return entry.reason
    return None


def check_exclude_fresh(
    entries: Sequence[ExcludeEntry], upstream: Mapping[str, set[str] | None]
) -> None:
    stale: list[str] = []
    for entry in entries:
        names = upstream.get(entry.path)
        if entry.variant is None:
            if entry.path not in upstream:
                stale.append(entry.path)
        elif names is None or entry.variant not in names:
            stale.append(f"{entry.path}#{entry.variant}")
    if stale:
        raise StaleEntryError(
            "exclude.yaml entries no longer exist upstream: " + ", ".join(sorted(stale))
        )
