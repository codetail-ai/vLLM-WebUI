import errno
import sys
import threading
import time
from types import SimpleNamespace

import httpx
import pytest
from huggingface_hub.errors import HFValidationError, RevisionNotFoundError
from huggingface_hub.utils import GatedRepoError as _HfGatedRepoError
from huggingface_hub.utils import HfHubHTTPError
from huggingface_hub.utils import RepositoryNotFoundError as _HfRepositoryNotFoundError

from app.models.backends import child, huggingface
from app.models.backends.base import (
    AccessDeniedError,
    DownloadAbortedError,
    GatedRepoError,
    RemoteFile,
)


def _gated_error():
    request = httpx.Request("GET", "https://huggingface.co/api/models/test/tree")
    return _HfGatedRepoError(message="gated", response=httpx.Response(403, request=request))


def test_list_files_maps_siblings_with_lfs_sha_and_commit(monkeypatch):
    siblings = [
        SimpleNamespace(rfilename="config.json", size=1024, lfs=None),
        SimpleNamespace(
            rfilename="model.safetensors", size=4096, lfs=SimpleNamespace(sha256="ab" * 32)
        ),
    ]

    class FakeApi:
        def model_info(self, repo_id, revision=None, token=None, files_metadata=False):
            assert repo_id == "Qwen/Qwen3.5-4B"
            assert revision == "c0ffee"
            assert files_metadata is True
            return SimpleNamespace(siblings=siblings, sha="c0ffee")

    monkeypatch.setattr(huggingface, "HfApi", FakeApi)
    files, commit = huggingface.list_files("Qwen/Qwen3.5-4B", token=None, revision="c0ffee")
    expected = [
        RemoteFile(name="config.json", size=1024),
        RemoteFile(name="model.safetensors", size=4096, sha256="ab" * 32),
    ]
    assert files == expected
    assert commit == "c0ffee"


class _FakeStream:
    def __init__(self, status, calls, url, headers):
        self.status_code = status
        calls.append((url, headers))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("boom", request=None, response=None)

    def iter_bytes(self):
        yield b"{"


def _fake_stream(monkeypatch, status):
    calls = []

    def stream(method, url, headers, follow_redirects, timeout):
        return _FakeStream(status, calls, url, headers)

    monkeypatch.setattr(huggingface.httpx, "stream", stream)
    return calls


def test_probe_reads_one_byte_at_pinned_revision_with_token(monkeypatch):
    calls = _fake_stream(monkeypatch, 206)
    huggingface.probe("Qwen/Qwen3.5-4B", RemoteFile(name="config.json", size=1), "hf_x", "c0ffee")
    url, headers = calls[0]
    assert url.endswith("/Qwen/Qwen3.5-4B/resolve/c0ffee/config.json")
    assert headers == {"Range": "bytes=0-0", "Authorization": "Bearer hf_x"}


@pytest.mark.parametrize("status", [401, 403, 404])
def test_probe_denied_statuses_raise_access_denied(monkeypatch, status):
    _fake_stream(monkeypatch, status)
    with pytest.raises(AccessDeniedError):
        huggingface.probe("r", RemoteFile(name="f", size=1), None, None)


def test_probe_server_error_propagates(monkeypatch):
    _fake_stream(monkeypatch, 502)
    with pytest.raises(httpx.HTTPStatusError):
        huggingface.probe("r", RemoteFile(name="f", size=1), None, None)


def test_list_files_gated_raises(monkeypatch):
    class FakeApi:
        def model_info(self, repo_id, revision=None, token=None, files_metadata=False):
            raise _gated_error()

    monkeypatch.setattr(huggingface, "HfApi", FakeApi)
    with pytest.raises(GatedRepoError):
        huggingface.list_files("meta-llama/Llama-3.1-8B-Instruct", token=None)


def test_fetch_calls_hf_hub_download(monkeypatch, tmp_path):
    calls = []

    def fake_hf_hub_download(repo_id, filename, local_dir, token, revision):
        calls.append((repo_id, filename, local_dir, token, revision))

    monkeypatch.setattr(huggingface, "hf_hub_download", fake_hf_hub_download)
    huggingface._fetch("Qwen/Qwen3.5-4B", "config.json", tmp_path, "hf_x", "c0ffee")
    assert calls == [("Qwen/Qwen3.5-4B", "config.json", tmp_path, "hf_x", "c0ffee")]


def test_fetch_gated_raises(monkeypatch, tmp_path):
    def fake_hf_hub_download(repo_id, filename, local_dir, token, revision):
        raise _gated_error()

    monkeypatch.setattr(huggingface, "hf_hub_download", fake_hf_hub_download)
    with pytest.raises(GatedRepoError):
        huggingface._fetch("meta-llama/Llama-3.1-8B-Instruct", "config.json", tmp_path, None, None)


def _fake_child(monkeypatch, code: str):
    monkeypatch.setattr(
        huggingface, "_child_argv",
        lambda repo_id, filename, dest, revision: [sys.executable, "-c", code],
    )


def test_download_file_runs_child_and_reports_progress(monkeypatch, tmp_path):
    _fake_child(
        monkeypatch,
        "import os; assert os.environ['VLLM_WEBUI_HF_TOKEN'] == 'hf_x';"
        "assert os.environ['HF_HUB_DISABLE_PROGRESS_BARS'] == '1'",
    )
    progress = []
    file = RemoteFile(name="config.json", size=1024)
    huggingface.download_file("Qwen/Qwen3.5-4B", file, tmp_path, "hf_x", progress.append)
    assert progress == [1024]


def test_download_file_removes_partials_left_by_killed_children(monkeypatch, tmp_path):
    cache = tmp_path / ".cache" / "huggingface" / "download"
    cache.mkdir(parents=True)
    orphan = cache / "abc=.deadbeef.1234abcd.incomplete"
    orphan.write_bytes(b"x" * 10)
    keep = cache / "config.json.metadata"
    keep.write_text("m")
    _fake_child(monkeypatch, "pass")
    huggingface.download_file("r", RemoteFile(name="m", size=1), tmp_path, None, lambda n: None)
    assert not orphan.exists()
    assert keep.exists()


def test_download_file_maps_child_exit_codes(monkeypatch, tmp_path):
    file = RemoteFile(name="config.json", size=1024)
    _fake_child(monkeypatch, f"raise SystemExit({huggingface.EXIT_GATED})")
    with pytest.raises(GatedRepoError):
        huggingface.download_file("r", file, tmp_path, None, lambda n: None)
    _fake_child(monkeypatch, f"raise SystemExit({huggingface.EXIT_NOT_FOUND})")
    with pytest.raises(FileNotFoundError):
        huggingface.download_file("r", file, tmp_path, None, lambda n: None)
    _fake_child(monkeypatch, "import sys; sys.stderr.write('boom'); raise SystemExit(1)")
    with pytest.raises(RuntimeError, match="boom"):
        huggingface.download_file("r", file, tmp_path, None, lambda n: None)


def test_download_file_abort_kills_hung_child(monkeypatch, tmp_path):
    _fake_child(monkeypatch, "import time; time.sleep(60)")
    abort = threading.Event()
    threading.Timer(0.3, abort.set).start()
    started = time.monotonic()
    with pytest.raises(DownloadAbortedError):
        huggingface.download_file(
            "r", RemoteFile(name="m", size=1), tmp_path, None, lambda n: None, abort
        )
    assert time.monotonic() - started < 5


def test_list_files_real_gated_error_raises(monkeypatch):
    request = httpx.Request("GET", "https://huggingface.co/api/models/test/tree")
    response = httpx.Response(403, request=request)
    real_gated_error = _HfGatedRepoError(message="test gated repo", response=response)

    class FakeApi:
        def model_info(self, repo_id, revision=None, token=None, files_metadata=False):
            raise real_gated_error

    monkeypatch.setattr(huggingface, "HfApi", FakeApi)
    with pytest.raises(GatedRepoError):
        huggingface.list_files("meta-llama/Llama-3.1-8B-Instruct", token=None)


def _make_repo_not_found_error() -> _HfRepositoryNotFoundError:
    request = httpx.Request("GET", "https://huggingface.co/api/models/test/tree")
    response = httpx.Response(404, request=request)
    return _HfRepositoryNotFoundError(
        message="Repository Not Found",
        response=response,
    )


def test_list_files_repo_not_found_raises(monkeypatch):
    class FakeApi:
        def model_info(self, repo_id, revision=None, token=None, files_metadata=False):
            raise _make_repo_not_found_error()

    monkeypatch.setattr(huggingface, "HfApi", FakeApi)
    with pytest.raises(FileNotFoundError):
        huggingface.list_files("RedHatAI/gemma-4-E2B-it-FP8-dynamic", token=None)


def test_fetch_repo_not_found_raises(monkeypatch, tmp_path):
    def fake_hf_hub_download(repo_id, filename, local_dir, token, revision):
        raise _make_repo_not_found_error()

    monkeypatch.setattr(huggingface, "hf_hub_download", fake_hf_hub_download)
    with pytest.raises(FileNotFoundError):
        huggingface._fetch(
            "RedHatAI/gemma-4-E2B-it-FP8-dynamic", "config.json", tmp_path, None, None
        )


def test_main_maps_errors_to_exit_codes(monkeypatch, tmp_path):
    def gated(*a, **k):
        raise _gated_error()

    monkeypatch.setattr(huggingface, "hf_hub_download", gated)
    assert huggingface._main(["r", "f", str(tmp_path), ""]) == huggingface.EXIT_GATED

    def not_found(*a, **k):
        raise _make_repo_not_found_error()

    monkeypatch.setattr(huggingface, "hf_hub_download", not_found)
    assert huggingface._main(["r", "f", str(tmp_path), ""]) == huggingface.EXIT_NOT_FOUND
    monkeypatch.setattr(huggingface, "hf_hub_download", lambda *a, **k: None)
    assert huggingface._main(["r", "f", str(tmp_path), ""]) == 0


def _http_error(status: int) -> HfHubHTTPError:
    request = httpx.Request("GET", "https://huggingface.co/r/resolve/main/f")
    return HfHubHTTPError("http", response=httpx.Response(status, request=request))


@pytest.mark.parametrize("status", [401, 403, 404])
def test_main_maps_http_denied_to_access_denied_exit(monkeypatch, tmp_path, status):
    def denied(*a, **k):
        raise _http_error(status)

    monkeypatch.setattr(huggingface, "hf_hub_download", denied)
    assert huggingface._main(["r", "f", str(tmp_path), ""]) == huggingface.EXIT_ACCESS_DENIED


def test_main_lets_server_errors_propagate_as_generic_failure(monkeypatch, tmp_path):
    def boom(*a, **k):
        raise _http_error(502)

    monkeypatch.setattr(huggingface, "hf_hub_download", boom)
    with pytest.raises(HfHubHTTPError):
        huggingface._main(["r", "f", str(tmp_path), ""])


@pytest.mark.parametrize(
    ("err", "code"),
    [(errno.ENOSPC, "EXIT_DISK_FULL"), (errno.EROFS, "EXIT_DISK_UNWRITABLE"),
     (errno.EACCES, "EXIT_DISK_UNWRITABLE")],
)
def test_main_maps_disk_errors_to_exit_codes(monkeypatch, tmp_path, err, code):
    def disk(*a, **k):
        raise OSError(err, "disk")

    monkeypatch.setattr(huggingface, "hf_hub_download", disk)
    assert huggingface._main(["r", "f", str(tmp_path), ""]) == getattr(child, code)


@pytest.mark.parametrize(
    ("message", "code"),
    [
        pytest.param(
            "Task error: File reconstruction error: IO Error: "
            "No space left on device (os error 28)",
            "EXIT_DISK_FULL",
            id="hf_xet_tmpfs_full_is_not_oserror",
        ),
        pytest.param(
            "IO Error: Read-only file system (os error 30)",
            "EXIT_DISK_UNWRITABLE",
            id="read_only_filesystem",
        ),
    ],
)
def test_main_maps_xet_disk_errors_to_exit_codes(monkeypatch, tmp_path, message, code):
    def xet(*a, **k):
        raise RuntimeError(message)

    monkeypatch.setattr(huggingface, "hf_hub_download", xet)
    assert huggingface._main(["r", "f", str(tmp_path), ""]) == getattr(child, code)


def test_main_lets_other_xet_errors_propagate(monkeypatch, tmp_path):
    def xet(*a, **k):
        raise RuntimeError("Task error: connection reset by peer (os error 104)")

    monkeypatch.setattr(huggingface, "hf_hub_download", xet)
    with pytest.raises(RuntimeError):
        huggingface._main(["r", "f", str(tmp_path), ""])


def test_download_file_maps_permanent_exit_codes(monkeypatch, tmp_path):
    file = RemoteFile(name="config.json", size=1024)
    _fake_child(monkeypatch, f"raise SystemExit({huggingface.EXIT_ACCESS_DENIED})")
    with pytest.raises(AccessDeniedError):
        huggingface.download_file("r", file, tmp_path, None, lambda n: None)
    _fake_child(monkeypatch, f"raise SystemExit({child.EXIT_DISK_FULL})")
    with pytest.raises(OSError) as excinfo:
        huggingface.download_file("r", file, tmp_path, None, lambda n: None)
    assert excinfo.value.errno == errno.ENOSPC
    _fake_child(monkeypatch, f"raise SystemExit({child.EXIT_DISK_UNWRITABLE})")
    with pytest.raises(OSError) as excinfo:
        huggingface.download_file("r", file, tmp_path, None, lambda n: None)
    assert excinfo.value.errno == errno.EROFS


def test_probe_does_not_forward_token_to_cdn_redirect_host(monkeypatch):
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.host == "huggingface.co":
            return httpx.Response(302, headers={"Location": "https://cdn.example.net/blob"})
        return httpx.Response(206, content=b"{")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    monkeypatch.setattr(
        huggingface.httpx, "stream",
        lambda method, url, headers, follow_redirects, timeout: client.stream(
            method, url, headers=headers, follow_redirects=follow_redirects
        ),
    )
    huggingface.probe("r", RemoteFile(name="f", size=1), "hf_x", None)
    assert [r.url.host for r in requests] == ["huggingface.co", "cdn.example.net"]
    assert requests[0].headers["Authorization"] == "Bearer hf_x"
    assert "Authorization" not in requests[1].headers


def test_download_file_child_with_large_stderr_does_not_hang(monkeypatch, tmp_path):
    _fake_child(
        monkeypatch,
        "import sys; sys.stderr.write('x' * (2 * 1024 * 1024) + 'TAIL'); raise SystemExit(1)",
    )
    outcome = {}

    def call():
        try:
            huggingface.download_file(
                "r", RemoteFile(name="f", size=1), tmp_path, None, lambda n: None
            )
        except BaseException as exc:
            outcome["error"] = exc

    worker = threading.Thread(target=call, daemon=True)
    worker.start()
    worker.join(30)
    assert not worker.is_alive(), "download_file hung on large child stderr"
    assert isinstance(outcome["error"], RuntimeError)
    detail = str(outcome["error"])
    assert detail.endswith("TAIL")
    assert detail == "download of f failed: " + "x" * 496 + "TAIL"


@pytest.mark.parametrize(
    "error",
    [
        RevisionNotFoundError(
            "Revision Not Found",
            response=httpx.Response(404, request=httpx.Request("GET", "https://huggingface.co")),
        ),
        HFValidationError("bad repo id"),
    ],
)
def test_list_files_unknown_revision_or_invalid_repo_is_not_found(monkeypatch, error):
    class FakeApi:
        def model_info(self, repo_id, revision=None, token=None, files_metadata=False):
            raise error

    monkeypatch.setattr(huggingface, "HfApi", FakeApi)
    with pytest.raises(FileNotFoundError):
        huggingface.list_files("a/b", token=None, revision="typo")
