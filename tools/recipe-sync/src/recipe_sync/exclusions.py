from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

import yaml

_HEADER = (
    "# Variants left out of the catalog. Regenerated on every run; do not edit by hand.\n"
    "# If a rule is wrong, fix src/recipe_sync/rules.py. Add variants they miss to exclude.yaml.\n"
)


@dataclass(frozen=True)
class Exclusion:
    path: str
    variant: str | None
    repo_id: str | None
    reason: str
    evidence: str


def _to_dict(record: Exclusion) -> dict:
    entry: dict = {"path": record.path}
    if record.variant is not None:
        entry["variant"] = record.variant
    if record.repo_id is not None:
        entry["repo_id"] = record.repo_id
    entry["reason"] = record.reason
    entry["evidence"] = record.evidence
    return entry


def write_exclusions(path: Path, commit: str, records: Iterable[Exclusion]) -> None:
    ordered = sorted(records, key=lambda r: (r.path, r.variant or ""))
    body = yaml.safe_dump(
        {"commit": commit, "exclusions": [_to_dict(r) for r in ordered]},
        sort_keys=False,
        allow_unicode=True,
    )
    path.write_text(_HEADER + body, encoding="utf-8")
