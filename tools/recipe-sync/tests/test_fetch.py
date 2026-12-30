import tarfile

import pytest

from recipe_sync.fetch import extract_tarball, resolve_head_commit

SHA = "5b52d0867da7b7f06563456f20ef1b5281e3528f"


def test_extract_tarball_returns_single_root(tmp_path):
    src = tmp_path / "src" / "recipes-abc123"
    (src / "models" / "Org").mkdir(parents=True)
    (src / "models" / "Org" / "M.yaml").write_text("meta: {}\n", encoding="utf-8")
    tar_path = tmp_path / "source.tar.gz"
    with tarfile.open(tar_path, "w:gz") as tar:
        tar.add(src, arcname="recipes-abc123")

    dest = tmp_path / "dest"
    dest.mkdir()
    root = extract_tarball(tar_path, dest)
    assert root.name == "recipes-abc123"
    assert (root / "models" / "Org" / "M.yaml").is_file()


def _recording_get(status, body):
    calls = []

    def fake_get(url, headers):
        calls.append((url, dict(headers)))
        return status, body

    return fake_get, calls


def test_resolve_head_commit_ok():
    http_get, calls = _recording_get(200, (SHA + "\n").encode())
    assert resolve_head_commit("vllm-project/recipes", http_get, None) == SHA
    url, headers = calls[0]
    assert url == "https://api.github.com/repos/vllm-project/recipes/commits/HEAD"
    assert headers["Accept"] == "application/vnd.github.sha"
    assert headers["User-Agent"] == "recipe-sync"
    assert "Authorization" not in headers


def test_resolve_head_commit_with_token():
    http_get, calls = _recording_get(200, SHA.encode())
    resolve_head_commit("vllm-project/recipes", http_get, "t0k")
    assert calls[0][1]["Authorization"] == "Bearer t0k"


def test_resolve_head_commit_non_200():
    http_get, _ = _recording_get(403, b"rate limited")
    with pytest.raises(RuntimeError, match="403"):
        resolve_head_commit("vllm-project/recipes", http_get, None)


def test_resolve_head_commit_bad_body():
    http_get, _ = _recording_get(200, b"<html>")
    with pytest.raises(RuntimeError):
        resolve_head_commit("vllm-project/recipes", http_get, None)
