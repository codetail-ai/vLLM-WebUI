import errno

import pytest

from app.models.backends import mock
from app.models.backends.base import GatedRepoError


@pytest.fixture(autouse=True)
def _clear_plans():
    mock.clear_failure_plans()
    yield
    mock.clear_failure_plans()


def test_list_files_known_repo():
    files, _ = mock.list_files("Qwen/Qwen3.5-4B", token=None)
    assert [f.name for f in files] == ["config.json", "model.safetensors", "tokenizer.json"]
    assert sum(f.size for f in files) == 6144


def test_list_files_unknown_repo_raises_file_not_found():
    with pytest.raises(FileNotFoundError):
        mock.list_files("nope/nothing", token=None)


def test_list_files_gated_repo_without_token_raises():
    with pytest.raises(GatedRepoError):
        mock.list_files("meta-llama/Llama-3.1-8B-Instruct", token=None)


def test_list_files_gated_repo_with_token_succeeds():
    files, _ = mock.list_files("meta-llama/Llama-3.1-8B-Instruct", token="hf_valid")
    assert len(files) > 0


def test_download_file_writes_expected_bytes(tmp_path):
    files, _ = mock.list_files("Qwen/Qwen3.5-4B", token=None)
    progress: list[int] = []
    mock.download_file("Qwen/Qwen3.5-4B", files[0], tmp_path, None, progress.append)
    written = tmp_path / files[0].name
    assert written.stat().st_size == files[0].size
    assert progress == [files[0].size]


def test_download_file_failure_plan_raises_then_succeeds(tmp_path):
    mock.set_failure_plan("Qwen/Qwen3.5-4B", [ConnectionError("flaky"), None])
    files, _ = mock.list_files("Qwen/Qwen3.5-4B", token=None)
    with pytest.raises(ConnectionError):
        mock.download_file("Qwen/Qwen3.5-4B", files[0], tmp_path, None, lambda n: None)
    mock.download_file("Qwen/Qwen3.5-4B", files[0], tmp_path, None, lambda n: None)
    assert (tmp_path / files[0].name).stat().st_size == files[0].size


def test_download_file_disk_full_plan(tmp_path):
    mock.set_failure_plan("Qwen/Qwen3.5-4B", [OSError(errno.ENOSPC, "No space left on device")])
    files, _ = mock.list_files("Qwen/Qwen3.5-4B", token=None)
    with pytest.raises(OSError) as excinfo:
        mock.download_file("Qwen/Qwen3.5-4B", files[0], tmp_path, None, lambda n: None)
    assert excinfo.value.errno == errno.ENOSPC
