import datetime
import http.client
from collections.abc import Callable, Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path

import yaml

from recipe_sync.net import HttpGet

MODELSCOPE_API = "https://www.modelscope.cn/api/v1/models/"
PROBE_WORKERS = 8

_HEADER = (
    "# ModelScope mapping cache, maintained by recipe-sync. Keys are HuggingFace repo ids.\n"
    "# Missing rows are probed with the same repo id and written back. missing: true means the probe found nothing; it is not rechecked until --refresh.\n"  # noqa: E501
    "# For repos renamed on ModelScope (for example, meta-llama/* is LLM-Research/* there), fill in repo_id by hand and set manual: true.\n"  # noqa: E501
    "# First check that curl https://www.modelscope.cn/api/v1/models/<repo_id> returns 200. Probing never overwrites manual rows.\n"  # noqa: E501
)


class Probe(Enum):
    FOUND = "found"
    MISSING = "missing"
    ERROR = "error"


@dataclass(frozen=True)
class MsEntry:
    repo_id: str | None = None
    missing: bool = False
    manual: bool = False
    checked_at: str | None = None


@dataclass
class MsResolution:
    mapping: dict[str, str | None]
    entries: dict[str, MsEntry]
    warnings: list[str] = field(default_factory=list)
    attention: list[str] = field(default_factory=list)
    probed: int = 0


def _parse_row(key: str, raw: object) -> MsEntry:
    if not isinstance(raw, dict):
        raise ValueError(f"ms-meta row {key}: must be a mapping")
    repo_id = raw.get("repo_id")
    missing = bool(raw.get("missing", False))
    manual = bool(raw.get("manual", False))
    checked_at = raw.get("checked_at")
    if isinstance(checked_at, datetime.date):
        checked_at = checked_at.isoformat()
    if manual:
        if not repo_id:
            raise ValueError(f"ms-meta row {key}: manual row requires repo_id")
    elif bool(repo_id) == missing:
        raise ValueError(f"ms-meta row {key}: need exactly one of repo_id or missing: true")
    return MsEntry(repo_id=repo_id, missing=missing, manual=manual, checked_at=checked_at)


def load_ms_meta(path: Path) -> dict[str, MsEntry]:
    if not path.exists():
        return {}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    rows = data.get("entries") or {}
    return {key: _parse_row(key, raw) for key, raw in rows.items()}


def _to_dict(entry: MsEntry) -> dict:
    row: dict = {}
    if entry.repo_id is not None:
        row["repo_id"] = entry.repo_id
    if entry.missing:
        row["missing"] = True
    if entry.manual:
        row["manual"] = True
    if entry.checked_at is not None:
        row["checked_at"] = entry.checked_at
    return row


def save_ms_meta(path: Path, entries: Mapping[str, MsEntry]) -> None:
    body = yaml.safe_dump(
        {"entries": {key: _to_dict(entry) for key, entry in entries.items()}},
        sort_keys=True,
        allow_unicode=True,
    )
    path.write_text(_HEADER + body, encoding="utf-8")


def probe_modelscope(repo_id: str, http_get: HttpGet) -> Probe:
    try:
        status, _ = http_get(MODELSCOPE_API + repo_id, {})
    except (OSError, http.client.HTTPException):
        return Probe.ERROR
    if status == 200:
        return Probe.FOUND
    if status == 404:
        return Probe.MISSING
    return Probe.ERROR


def resolve_modelscope(
    cache: Mapping[str, MsEntry],
    repo_ids: Iterable[str],
    *,
    refresh: bool,
    probe: Callable[[str], Probe],
    today: str,
) -> MsResolution:
    result = MsResolution(mapping={}, entries={})
    keys = sorted(set(repo_ids))
    targets: dict[str, str] = {}
    for key in keys:
        cached = cache.get(key)
        if cached is not None and cached.manual:
            if refresh:
                targets[key] = cached.repo_id
        elif cached is None or refresh:
            targets[key] = key
    with ThreadPoolExecutor(max_workers=PROBE_WORKERS) as pool:
        outcomes = dict(zip(targets, pool.map(probe, targets.values()), strict=True))
    result.probed = len(outcomes)
    for key in keys:
        cached = cache.get(key)
        if cached is not None and cached.manual:
            result.entries[key] = cached
            result.mapping[key] = cached.repo_id
            if refresh:
                outcome = outcomes[key]
                if outcome is Probe.MISSING:
                    result.mapping[key] = None
                    result.attention.append(
                        f"manual row {key} -> {cached.repo_id} returned 404;"
                        " modelscope_id=null this run"
                    )
                elif outcome is Probe.ERROR:
                    result.warnings.append(
                        f"ModelScope probe failed for {key}; using cached value"
                    )
            continue
        if cached is not None and not refresh:
            result.entries[key] = cached
            result.mapping[key] = cached.repo_id
            continue
        outcome = outcomes[key]
        if outcome is Probe.FOUND:
            result.entries[key] = MsEntry(repo_id=key, checked_at=today)
            result.mapping[key] = key
        elif outcome is Probe.MISSING:
            result.entries[key] = MsEntry(missing=True, checked_at=today)
            result.mapping[key] = None
        elif cached is not None:
            result.entries[key] = cached
            result.mapping[key] = cached.repo_id
            result.warnings.append(f"ModelScope probe failed for {key}; using cached value")
        else:
            result.mapping[key] = None
            result.warnings.append(
                f"ModelScope probe failed for {key}; modelscope_id=null this run"
            )
    referenced = set(keys)
    for key in sorted(cache):
        if cache[key].manual and key not in referenced:
            result.entries[key] = cache[key]
            result.attention.append(f"manual row {key} is not referenced by any kept variant")
    return result
