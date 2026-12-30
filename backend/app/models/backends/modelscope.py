import os
import sys
import threading
from collections.abc import Callable
from pathlib import Path

import httpx
from modelscope.hub.errors import AuthenticationError, NotExistError, PermissionDeniedError
from modelscope.hub.file_download import get_file_download_url, model_file_download
from modelscope.hub.utils.utils import get_endpoint
from urllib3.exceptions import MaxRetryError

from app.models.backends.base import AccessDeniedError, GatedRepoError, RemoteFile
from app.models.backends.child import EXIT_ACCESS_DENIED, disk_exit_code, run_download

DEFAULT_REVISION = "master"
TIMEOUT_SECONDS = 15.0
TOKEN_ENV = "VLLM_WEBUI_MODELSCOPE_TOKEN"
_DENIED_ERRORS = (AuthenticationError, NotExistError, PermissionDeniedError)


def _headers(token: str | None) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"} if token else {}


def list_files(
    repo_id: str, token: str | None, revision: str | None = None
) -> tuple[list[RemoteFile], str | None]:
    resp = httpx.get(
        f"{get_endpoint()}/api/v1/models/{repo_id}/repo/files",
        params={"Revision": revision or DEFAULT_REVISION, "Recursive": "True"},
        headers=_headers(token),
        timeout=TIMEOUT_SECONDS,
    )
    if resp.status_code in (401, 403):
        raise GatedRepoError(repo_id)
    if resp.status_code == 404:
        raise FileNotFoundError(repo_id)
    resp.raise_for_status()
    blobs = [f for f in resp.json()["Data"]["Files"] if f.get("Type", "blob") == "blob"]
    files = [
        RemoteFile(name=f["Path"], size=int(f.get("Size", 0)), sha256=f.get("Sha256") or None)
        for f in blobs
    ]
    latest = max(
        (f for f in blobs if f.get("Revision")),
        key=lambda f: f.get("CommittedDate", 0),
        default=None,
    )
    return files, latest["Revision"] if latest else revision


def probe(repo_id: str, file: RemoteFile, token: str | None, revision: str | None) -> None:
    headers = {"Range": "bytes=0-0", **_headers(token)}
    url = get_file_download_url(repo_id, file.name, revision or DEFAULT_REVISION)
    with httpx.stream(
        "GET", url, headers=headers, follow_redirects=True, timeout=TIMEOUT_SECONDS
    ) as resp:
        if resp.status_code in (401, 403, 404):
            raise AccessDeniedError(f"{resp.status_code} {file.name}")
        resp.raise_for_status()
        next(resp.iter_bytes(), b"")


def _child_argv(
    repo_id: str, filename: str, dest_dir: Path, revision: str | None
) -> list[str]:
    return [
        sys.executable, "-m", "app.models.backends.modelscope",
        repo_id, filename, str(dest_dir), revision or "",
    ]


def download_file(
    repo_id: str,
    file: RemoteFile,
    dest_dir: Path,
    token: str | None,
    on_progress: Callable[[int], None],
    abort: threading.Event | None = None,
    revision: str | None = None,
) -> None:
    run_download(
        _child_argv(repo_id, file.name, dest_dir, revision),
        {"TQDM_DISABLE": "1"}, TOKEN_ENV, token, repo_id, file, on_progress, abort,
    )


def _main(argv: list[str]) -> int:
    repo_id, filename, dest_dir, revision = argv
    try:
        model_file_download(
            model_id=repo_id, file_path=filename, revision=revision or None,
            local_dir=dest_dir, token=os.environ.get(TOKEN_ENV) or None,
        )
    except _DENIED_ERRORS as exc:
        return _access_denied(exc)
    except MaxRetryError as exc:
        code = disk_exit_code(exc, getattr(exc.reason, "errno", None))
        if code is None:
            raise
        return code
    except OSError as exc:
        if isinstance(exc.__cause__, _DENIED_ERRORS):
            return _access_denied(exc)
        code = disk_exit_code(exc, exc.errno)
        if code is None:
            raise
        return code
    return 0


def _access_denied(exc: Exception) -> int:
    print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
    return EXIT_ACCESS_DENIED


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
