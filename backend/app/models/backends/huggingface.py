import os
import re
import sys
import threading
from collections.abc import Callable
from pathlib import Path

import httpx
from huggingface_hub import HfApi, hf_hub_download, hf_hub_url
from huggingface_hub.errors import HFValidationError as _HfValidationError
from huggingface_hub.errors import RevisionNotFoundError as _HfRevisionNotFoundError
from huggingface_hub.utils import GatedRepoError as _HfGatedRepoError
from huggingface_hub.utils import HfHubHTTPError as _HfHubHTTPError
from huggingface_hub.utils import RepositoryNotFoundError as _HfRepositoryNotFoundError

from app.models.backends.base import AccessDeniedError, GatedRepoError, RemoteFile
from app.models.backends.child import (
    EXIT_ACCESS_DENIED,
    EXIT_GATED,
    EXIT_NOT_FOUND,
    disk_exit_code,
    run_download,
)

_XET_OS_ERROR = re.compile(r"\(os error (\d+)\)")
TOKEN_ENV = "VLLM_WEBUI_HF_TOKEN"
PROBE_TIMEOUT_SECONDS = 15.0


def list_files(
    repo_id: str, token: str | None, revision: str | None = None
) -> tuple[list[RemoteFile], str | None]:
    try:
        info = HfApi().model_info(repo_id, revision=revision, token=token, files_metadata=True)
    except _HfGatedRepoError as exc:
        raise GatedRepoError(repo_id) from exc
    except (
        _HfRepositoryNotFoundError, _HfRevisionNotFoundError, _HfValidationError
    ) as exc:
        raise FileNotFoundError(f"{repo_id} (revision: {revision or 'default'})") from exc
    files = [
        RemoteFile(name=s.rfilename, size=s.size or 0, sha256=s.lfs.sha256 if s.lfs else None)
        for s in info.siblings
    ]
    return files, info.sha


def probe(repo_id: str, file: RemoteFile, token: str | None, revision: str | None) -> None:
    headers = {"Range": "bytes=0-0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    url = hf_hub_url(repo_id, file.name, revision=revision)
    with httpx.stream(
        "GET", url, headers=headers, follow_redirects=True, timeout=PROBE_TIMEOUT_SECONDS
    ) as resp:
        if resp.status_code in (401, 403, 404):
            raise AccessDeniedError(f"{resp.status_code} {file.name}")
        resp.raise_for_status()
        next(resp.iter_bytes(), b"")


def _fetch(
    repo_id: str, filename: str, dest_dir: Path, token: str | None, revision: str | None
) -> None:
    try:
        hf_hub_download(
            repo_id=repo_id, filename=filename, local_dir=dest_dir, token=token,
            revision=revision,
        )
    except _HfGatedRepoError as exc:
        raise GatedRepoError(repo_id) from exc
    except _HfRepositoryNotFoundError as exc:
        raise FileNotFoundError(repo_id) from exc
    except _HfHubHTTPError as exc:
        status = exc.response.status_code if exc.response is not None else None
        if status in (401, 403, 404):
            raise AccessDeniedError(f"{status} {filename}") from exc
        raise


def _child_argv(
    repo_id: str, filename: str, dest_dir: Path, revision: str | None
) -> list[str]:
    return [sys.executable, "-m", __name__, repo_id, filename, str(dest_dir), revision or ""]


def download_file(
    repo_id: str,
    file: RemoteFile,
    dest_dir: Path,
    token: str | None,
    on_progress: Callable[[int], None],
    abort: threading.Event | None = None,
    revision: str | None = None,
) -> None:
    for partial in (dest_dir / ".cache" / "huggingface" / "download").rglob("*.incomplete"):
        partial.unlink(missing_ok=True)
    run_download(
        _child_argv(repo_id, file.name, dest_dir, revision),
        {"HF_HUB_DISABLE_PROGRESS_BARS": "1"}, TOKEN_ENV, token, repo_id, file,
        on_progress, abort,
    )


def _main(argv: list[str]) -> int:
    repo_id, filename, dest_dir, revision = argv
    try:
        _fetch(
            repo_id, filename, Path(dest_dir), os.environ.get(TOKEN_ENV) or None,
            revision or None,
        )
    except GatedRepoError:
        return EXIT_GATED
    except AccessDeniedError as exc:
        print(f"AccessDeniedError: {exc}", file=sys.stderr)
        return EXIT_ACCESS_DENIED
    except FileNotFoundError:
        return EXIT_NOT_FOUND
    except OSError as exc:
        code = disk_exit_code(exc, exc.errno)
        if code is None:
            raise
        return code
    except RuntimeError as exc:
        match = _XET_OS_ERROR.search(str(exc))
        code = disk_exit_code(exc, int(match.group(1))) if match else None
        if code is None:
            raise
        return code
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
