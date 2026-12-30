import errno
import os
import subprocess
import sys
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path

import app
from app.models.backends.base import (
    AccessDeniedError,
    DownloadAbortedError,
    GatedRepoError,
    RemoteFile,
)

EXIT_GATED = 3
EXIT_NOT_FOUND = 4
EXIT_ACCESS_DENIED = 5
EXIT_DISK_FULL = 6
EXIT_DISK_UNWRITABLE = 7
APP_ROOT = Path(app.__file__).resolve().parent.parent
_DISK_FULL_ERRNOS = {errno.ENOSPC, errno.EDQUOT}
_DISK_UNWRITABLE_ERRNOS = {errno.EROFS, errno.EACCES, errno.EPERM}
_POLL_SECONDS = 0.5


def run_download(
    argv: list[str],
    extra_env: dict[str, str],
    token_env: str,
    token: str | None,
    repo_id: str,
    file: RemoteFile,
    on_progress: Callable[[int], None],
    abort: threading.Event | None,
) -> None:
    env = {**os.environ, **extra_env}
    env.pop(token_env, None)
    if token:
        env[token_env] = token
    with tempfile.TemporaryFile() as err:
        proc = subprocess.Popen(
            argv, cwd=APP_ROOT, env=env, stdout=subprocess.DEVNULL, stderr=err,
        )
        while True:
            try:
                proc.wait(timeout=_POLL_SECONDS)
                break
            except subprocess.TimeoutExpired:
                if abort is not None and abort.is_set():
                    proc.kill()
                    proc.wait()
                    raise DownloadAbortedError(file.name) from None
        err.seek(0)
        stderr = err.read().decode(errors="replace")
    if proc.returncode == EXIT_GATED:
        raise GatedRepoError(repo_id)
    if proc.returncode == EXIT_NOT_FOUND:
        raise FileNotFoundError(repo_id)
    detail = stderr.strip()[-500:]
    if proc.returncode == EXIT_ACCESS_DENIED:
        raise AccessDeniedError(detail or file.name)
    if proc.returncode == EXIT_DISK_FULL:
        raise OSError(errno.ENOSPC, detail or "No space left on device")
    if proc.returncode == EXIT_DISK_UNWRITABLE:
        raise OSError(errno.EROFS, detail or "Models directory is not writable")
    if proc.returncode != 0:
        raise RuntimeError(f"download of {file.name} failed: {detail}")
    on_progress(file.size)


def disk_exit_code(exc: Exception, err: int | None) -> int | None:
    if err not in _DISK_FULL_ERRNOS | _DISK_UNWRITABLE_ERRNOS:
        return None
    print(f"{type(exc).__name__}: {exc}", file=sys.stderr)
    return EXIT_DISK_FULL if err in _DISK_FULL_ERRNOS else EXIT_DISK_UNWRITABLE
