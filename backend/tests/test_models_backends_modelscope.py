import errno
import subprocess
import sys
import threading
import time

import httpx
import pytest
import requests
from modelscope.hub.errors import NotExistError, PermissionDeniedError
from urllib3.exceptions import MaxRetryError, ProtocolError

from app.models.backends import child, modelscope
from app.models.backends.base import (
    AccessDeniedError,
    DownloadAbortedError,
    GatedRepoError,
    RemoteFile,
)


def _fake_get(monkeypatch, status: int, payload: dict | None = None):
    calls = []

    def fake_get(url, params, headers, timeout):
        calls.append((url, params, headers))
        request = httpx.Request("GET", url)
        return httpx.Response(status, json=payload or {}, request=request)

    monkeypatch.setattr(modelscope.httpx, "get", fake_get)
    return calls


def test_list_files_maps_rest_response_with_sha_and_latest_commit(monkeypatch):
    calls = _fake_get(monkeypatch, 200, {"Data": {"Files": [
        {"Path": "config.json", "Size": 1024, "Type": "blob", "Sha256": "aa",
         "Revision": "old", "CommittedDate": 1},
        {"Path": "model.safetensors", "Size": 4096, "Type": "blob", "Sha256": "bb",
         "Revision": "new", "CommittedDate": 9},
        {"Path": "some_dir", "Size": 0, "Type": "tree", "Revision": "newest",
         "CommittedDate": 99},
    ]}})
    files, commit = modelscope.list_files("Qwen/Qwen3.5-4B", token="ms_x")
    assert files == [
        RemoteFile(name="config.json", size=1024, sha256="aa"),
        RemoteFile(name="model.safetensors", size=4096, sha256="bb"),
    ]
    assert commit == "new"
    url, params, headers = calls[0]
    assert url.endswith("/api/v1/models/Qwen/Qwen3.5-4B/repo/files")
    assert params == {"Revision": "master", "Recursive": "True"}
    assert headers == {"Authorization": "Bearer ms_x"}


def test_list_files_uses_pinned_revision(monkeypatch):
    calls = _fake_get(monkeypatch, 200, {"Data": {"Files": [
        {"Path": "config.json", "Size": 1},
    ]}})
    files, commit = modelscope.list_files("Qwen/Qwen3.5-4B", token=None, revision="c0ffee")
    assert files == [RemoteFile(name="config.json", size=1)]
    assert commit == "c0ffee"
    assert calls[0][1]["Revision"] == "c0ffee"
    assert calls[0][2] == {}


def test_list_files_maps_errors(monkeypatch):
    _fake_get(monkeypatch, 404)
    with pytest.raises(FileNotFoundError):
        modelscope.list_files("nope/nothing", token=None)
    _fake_get(monkeypatch, 401)
    with pytest.raises(GatedRepoError):
        modelscope.list_files("private/repo", token=None)


class _FakeStream:
    def __init__(self, status):
        self.status_code = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("boom", request=None, response=None)

    def iter_bytes(self):
        yield b"{"


def test_probe_reads_one_byte_with_token(monkeypatch):
    calls = []

    def stream(method, url, headers, follow_redirects, timeout):
        calls.append((url, headers))
        return _FakeStream(206)

    monkeypatch.setattr(modelscope.httpx, "stream", stream)
    modelscope.probe("Qwen/Qwen3.5-4B", RemoteFile(name="config.json", size=1), "ms_x", "c0ffee")
    url, headers = calls[0]
    assert "Revision=c0ffee" in url and "FilePath=config.json" in url
    assert headers == {"Range": "bytes=0-0", "Authorization": "Bearer ms_x"}


def test_probe_denied_raises_access_denied(monkeypatch):
    monkeypatch.setattr(modelscope.httpx, "stream", lambda *a, **k: _FakeStream(403))
    with pytest.raises(AccessDeniedError):
        modelscope.probe("r/r", RemoteFile(name="f", size=1), None, None)


def test_main_passes_token_from_env_and_revision(monkeypatch, tmp_path):
    calls = []

    def fake_download(model_id, file_path, revision, local_dir, token):
        calls.append((model_id, file_path, revision, local_dir, token))

    monkeypatch.setattr(modelscope, "model_file_download", fake_download)
    monkeypatch.setenv(modelscope.TOKEN_ENV, "ms_x")
    argv = ["Qwen/Qwen3.5-4B", "config.json", str(tmp_path), "c0ffee"]
    assert modelscope._main(argv) == 0
    monkeypatch.delenv(modelscope.TOKEN_ENV)
    assert modelscope._main([*argv[:3], ""]) == 0
    assert calls == [
        ("Qwen/Qwen3.5-4B", "config.json", "c0ffee", str(tmp_path), "ms_x"),
        ("Qwen/Qwen3.5-4B", "config.json", None, str(tmp_path), None),
    ]


def _sdk_http_error(cause):
    error = requests.exceptions.HTTPError(str(cause))
    error.__cause__ = cause
    return error


@pytest.mark.parametrize(
    ("error", "code"),
    [
        (PermissionDeniedError("403"), "EXIT_ACCESS_DENIED"),
        (_sdk_http_error(PermissionDeniedError("403")), "EXIT_ACCESS_DENIED"),
        (_sdk_http_error(NotExistError("404")), "EXIT_ACCESS_DENIED"),
        (MaxRetryError(None, "f", OSError(errno.ENOSPC, "No space left")), "EXIT_DISK_FULL"),
        (OSError(errno.EROFS, "read-only"), "EXIT_DISK_UNWRITABLE"),
    ],
)
def test_main_maps_errors_to_exit_codes(monkeypatch, tmp_path, error, code):
    def fake_download(**kwargs):
        raise error

    monkeypatch.setattr(modelscope, "model_file_download", fake_download)
    assert modelscope._main(["r/r", "f", str(tmp_path), ""]) == getattr(child, code)


@pytest.mark.parametrize(
    "error",
    [MaxRetryError(None, "f", ProtocolError("reset")), requests.exceptions.HTTPError("502")],
)
def test_main_lets_network_errors_propagate(monkeypatch, tmp_path, error):
    def fake_download(**kwargs):
        raise error

    monkeypatch.setattr(modelscope, "model_file_download", fake_download)
    with pytest.raises(type(error)):
        modelscope._main(["r/r", "f", str(tmp_path), ""])


def _fake_child(monkeypatch, code: str):
    monkeypatch.setattr(
        modelscope, "_child_argv",
        lambda repo_id, filename, dest, revision: [sys.executable, "-c", code],
    )


def test_download_file_hands_the_token_over_by_env_only(monkeypatch, tmp_path):
    argv = modelscope._child_argv("r/r", "f", tmp_path, "c0ffee")
    assert argv[1:] == [
        "-m", "app.models.backends.modelscope", "r/r", "f", str(tmp_path), "c0ffee",
    ]
    _fake_child(
        monkeypatch, f"import os; assert os.environ['{modelscope.TOKEN_ENV}'] == 'ms_x'"
    )
    progress = []
    modelscope.download_file(
        "r/r", RemoteFile(name="f", size=1024), tmp_path, "ms_x", progress.append
    )
    assert progress == [1024]


def test_download_file_maps_child_exit_codes(monkeypatch, tmp_path):
    file = RemoteFile(name="f", size=1)
    _fake_child(monkeypatch, f"raise SystemExit({child.EXIT_ACCESS_DENIED})")
    with pytest.raises(AccessDeniedError):
        modelscope.download_file("r/r", file, tmp_path, None, lambda n: None)
    _fake_child(monkeypatch, f"raise SystemExit({child.EXIT_DISK_FULL})")
    with pytest.raises(OSError) as info:
        modelscope.download_file("r/r", file, tmp_path, None, lambda n: None)
    assert info.value.errno == errno.ENOSPC


def test_abort_stops_the_transfer(monkeypatch, tmp_path):
    target = tmp_path / "f"
    _fake_child(
        monkeypatch,
        f"import time\nwhile True:\n    open({str(target)!r}, 'a').write('x'); time.sleep(0.05)",
    )
    abort = threading.Event()
    threading.Timer(0.5, abort.set).start()
    started = time.monotonic()
    with pytest.raises(DownloadAbortedError):
        modelscope.download_file(
            "r/r", RemoteFile(name="f", size=1), tmp_path, None, lambda n: None, abort
        )
    assert time.monotonic() - started < 5
    written = target.stat().st_size
    time.sleep(0.3)
    assert target.stat().st_size == written


def test_child_entry_point_runs_as_a_module(tmp_path):
    result = subprocess.run(
        [*modelscope._child_argv("r/r", "f", tmp_path, None)[:3]],
        cwd=child.APP_ROOT, capture_output=True, text=True,
    )
    assert "not enough values to unpack" in result.stderr
