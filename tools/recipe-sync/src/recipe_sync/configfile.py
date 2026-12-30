import re
from dataclasses import dataclass
from pathlib import Path

import yaml

_COMMIT_LINE = re.compile(r"^commit:.*$", re.M)


@dataclass(frozen=True)
class SyncConfig:
    repo: str
    commit: str


def _read(path: Path) -> str:
    with path.open(encoding="utf-8", newline="") as f:
        return f.read()


def load_config(path: Path) -> SyncConfig:
    text = _read(path)
    count = len(_COMMIT_LINE.findall(text))
    if count != 1:
        raise ValueError(f"{path}: expected exactly one 'commit:' line, found {count}")
    data = yaml.safe_load(text)
    if not isinstance(data, dict):
        raise ValueError(f"{path}: must be a mapping with 'repo' and 'commit'")
    for field in ("repo", "commit"):
        if not isinstance(data.get(field), str):
            raise ValueError(f"{path}: field '{field}' must be a string")
    return SyncConfig(repo=data["repo"], commit=data["commit"])


def write_commit(path: Path, commit: str) -> None:
    text = _read(path)
    new_text, count = _COMMIT_LINE.subn(lambda _m: f"commit: {commit}", text)
    if count != 1:
        raise ValueError(f"{path}: expected exactly one 'commit:' line, found {count}")
    with path.open("w", encoding="utf-8", newline="") as f:
        f.write(new_text)
