import hashlib
import threading
from collections.abc import Callable
from pathlib import Path

from app.models.backends.base import AccessDeniedError, GatedRepoError, RemoteFile

MOCK_REVISION = "0000000000000000000000000000000000000000"


def _file(name: str, size: int) -> RemoteFile:
    return RemoteFile(name=name, size=size, sha256=hashlib.sha256(b"0" * size).hexdigest())


_CATALOG: dict[str, list[RemoteFile]] = {
    "Qwen/Qwen3.5-4B": [
        _file("config.json", 1024),
        _file("model.safetensors", 4096),
        _file("tokenizer.json", 1024),
    ],
    "meta-llama/Llama-3.1-8B-Instruct": [
        _file("config.json", 1024),
        _file("model.safetensors", 4096),
    ],
}

_GATED_REPOS = {"meta-llama/Llama-3.1-8B-Instruct"}

_FAILURE_PLANS: dict[str, list[Exception | None]] = {}


def set_failure_plan(repo_id: str, exceptions: list[Exception | None]) -> None:
    _FAILURE_PLANS[repo_id] = list(exceptions)


def clear_failure_plans() -> None:
    _FAILURE_PLANS.clear()


def list_files(
    repo_id: str, token: str | None, revision: str | None = None
) -> tuple[list[RemoteFile], str | None]:
    if repo_id in _GATED_REPOS and token is None:
        raise GatedRepoError(repo_id)
    if repo_id not in _CATALOG:
        raise FileNotFoundError(repo_id)
    return _CATALOG[repo_id], MOCK_REVISION


def probe(repo_id: str, file: RemoteFile, token: str | None, revision: str | None) -> None:
    if repo_id in _GATED_REPOS and token is None:
        raise AccessDeniedError(f"401 {file.name}")


def download_file(
    repo_id: str,
    file: RemoteFile,
    dest_dir: Path,
    token: str | None,
    on_progress: Callable[[int], None],
    abort: threading.Event | None = None,
    revision: str | None = None,
) -> None:
    plan = _FAILURE_PLANS.get(repo_id)
    if plan:
        exc = plan.pop(0)
        if exc is not None:
            raise exc
    dest_dir.mkdir(parents=True, exist_ok=True)
    (dest_dir / file.name).write_bytes(b"0" * file.size)
    on_progress(file.size)
