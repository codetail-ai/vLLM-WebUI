import threading
from collections.abc import Callable
from pathlib import Path, PurePosixPath
from typing import Protocol

from pydantic import BaseModel


class RemoteFile(BaseModel):
    name: str
    size: int
    sha256: str | None = None


class GatedRepoError(Exception):
    pass


class AccessDeniedError(Exception):
    ...


class DownloadAbortedError(Exception):
    ...


class DownloadBackend(Protocol):
    def list_files(
        self, repo_id: str, token: str | None, revision: str | None = None
    ) -> tuple[list[RemoteFile], str | None]:
        ...

    def probe(
        self, repo_id: str, file: RemoteFile, token: str | None, revision: str | None
    ) -> None:
        ...

    def download_file(
        self,
        repo_id: str,
        file: RemoteFile,
        dest_dir: Path,
        token: str | None,
        on_progress: Callable[[int], None],
        abort: threading.Event | None = None,
        revision: str | None = None,
    ) -> None: ...


_EXCLUDED_DIRS = {"onnx", "openvino", "coreml", "imgs", "images", "assets"}
_EXCLUDED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".pdf"}
_EXCLUDED_NAMES = {".gitattributes", ".DS_Store", "README.md", "LICENSE", "NOTICE"}


def _excluded(name: str) -> bool:
    path = PurePosixPath(name)
    if any(part in _EXCLUDED_DIRS for part in path.parts[:-1]):
        return True
    return path.name in _EXCLUDED_NAMES or path.suffix.lower() in _EXCLUDED_EXTS


def _is_torch_bin(name: str) -> bool:
    base = PurePosixPath(name).name
    return base.endswith((".bin", ".pth")) or base == "pytorch_model.bin.index.json"


def select_files(files: list[RemoteFile]) -> list[RemoteFile]:
    kept = [f for f in files if not _excluded(f.name)]
    if any(f.name.endswith(".safetensors") for f in kept):
        kept = [f for f in kept if not _is_torch_bin(f.name)]
    return kept
