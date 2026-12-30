import asyncio
import errno
import json
import shutil
from collections import defaultdict
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.config import Settings
from app.db.base import Base
from app.db.models import Download
from app.models import service
from app.models.backends import mock as mock_backend
from app.models.backends.base import AccessDeniedError, GatedRepoError, RemoteFile
from app.models.service import ModelScopeUnavailableError, precheck, resolve_repo_id
from app.models.statuses import DownloadStatus
from app.recipes.store import load_snapshot

FIXTURES_DIR = Path(__file__).parent / "fixtures"


@pytest.fixture(autouse=True)
def fast_retries(monkeypatch):
    monkeypatch.setattr(service, "RETRY_BACKOFF_INITIAL_SECONDS", 0.01)
    monkeypatch.setattr(service, "RETRY_BACKOFF_MAX_SECONDS", 0.05)
    yield
    mock_backend.clear_failure_plans()


@pytest.fixture
def snapshot():
    return load_snapshot(FIXTURES_DIR / "recipes-seed.json")


@pytest.fixture
def settings(tmp_path):
    return Settings(mock_model_downloads=True, models_dir=tmp_path / "models")


def test_resolve_repo_id_hf_uses_variant_model_id(snapshot):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-27b")
    assert resolve_repo_id(recipe, "gptq_int4", "hf") == "Qwen/Qwen3.5-27B-GPTQ-Int4"


def test_resolve_repo_id_modelscope_allowed_for_default_variant(snapshot):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-27b")
    assert resolve_repo_id(recipe, "default", "modelscope") == "Qwen/Qwen3.5-27B"


def test_resolve_repo_id_modelscope_allowed_for_quantized_variant(snapshot):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-27b")
    assert resolve_repo_id(recipe, "gptq_int4", "modelscope") == "Qwen/Qwen3.5-27B-GPTQ-Int4"


def test_resolve_repo_id_modelscope_blocked_for_quantized_variant(snapshot):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-27b")
    with pytest.raises(ModelScopeUnavailableError):
        resolve_repo_id(recipe, "fp8", "modelscope")


def test_resolve_repo_id_modelscope_blocked_when_no_mapping(snapshot):
    recipe = next(r for r in snapshot.recipes if r.id == "google/gemma-4-12b-it")
    with pytest.raises(ModelScopeUnavailableError):
        resolve_repo_id(recipe, "default", "modelscope")


def test_precheck_fits(snapshot, settings):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    result = precheck(settings, recipe, "default", "hf", token=None)
    assert result.repo_id == "Qwen/Qwen3.5-4B"
    assert result.total_bytes == 6144
    assert result.fits is True


def test_precheck_does_not_fit_when_disk_low(snapshot, settings, monkeypatch):
    monkeypatch.setattr(
        "shutil.disk_usage", lambda path: SimpleNamespace(total=0, used=0, free=100)
    )
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    result = precheck(settings, recipe, "default", "hf", token=None)
    assert result.fits is False


def test_precheck_gated_repo_raises(snapshot, settings):
    recipe = next(r for r in snapshot.recipes if r.id == "meta-llama/llama-3.1-8b-instruct")
    with pytest.raises(GatedRepoError):
        precheck(settings, recipe, "default", "hf", token=None)


async def _drain_until_terminal(
    download_id: str, initial: dict, timeout: float = 2.0
) -> list[dict]:
    events = []
    gen = service.subscribe(download_id, initial)
    async def _run():
        async for line in gen:
            payload = json.loads(line.removeprefix("data: ").strip())
            events.append(payload)
            if payload["status"] in service.TERMINAL_STATUSES:
                break
    await asyncio.wait_for(_run(), timeout=timeout)
    return events


def test_start_download_completes_via_mock(snapshot, settings, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        events = await _drain_until_terminal(row.id, initial)
        return row.id, events

    download_id, events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    assert events[-1]["bytes_done"] == 6144
    with session_factory() as db:
        final = db.get(Download, download_id)
        assert final.status == DownloadStatus.COMPLETED
        assert (tmp_path / "models" / "qwen/qwen3.5-4b" / "default" / "config.json").is_file()


def test_download_reports_subfile_progress_from_disk(snapshot, settings, tmp_path, monkeypatch):
    import threading

    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")

    release = threading.Event()

    class FakeBackend:
        @staticmethod
        def list_files(repo_id, token, revision=None):
            return [RemoteFile(name="model.safetensors", size=4096)], None

        @staticmethod
        def download_file(repo_id, file, dest_dir, token, on_progress, abort=None, revision=None):
            dest_dir.mkdir(parents=True, exist_ok=True)
            target = dest_dir / file.name
            target.write_bytes(b"0" * (file.size // 2))
            release.wait(timeout=5.0)
            target.write_bytes(b"0" * file.size)
            on_progress(file.size)

    monkeypatch.setattr(service, "_select_backend", lambda settings, source: FakeBackend)
    monkeypatch.setattr(service, "PROGRESS_POLL_SECONDS", 0.01)

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        events: list[dict] = []
        gen = service.subscribe(row.id, initial)

        async def _run():
            async for line in gen:
                payload = json.loads(line.removeprefix("data: ").strip())
                events.append(payload)
                if 0 < payload["bytes_done"] < payload["bytes_total"]:
                    release.set()
                if payload["status"] in service.TERMINAL_STATUSES:
                    break

        await asyncio.wait_for(_run(), timeout=5.0)
        return events

    events = asyncio.run(scenario())
    assert any(0 < e["bytes_done"] < e["bytes_total"] for e in events), (
        "expected at least one intermediate sub-file progress event"
    )
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    assert events[-1]["bytes_done"] == 4096


def test_start_download_network_retry_then_succeeds(snapshot, settings, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    mock_backend.set_failure_plan("Qwen/Qwen3.5-4B", [ConnectionError("flaky"), None, None, None])

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        return await _drain_until_terminal(row.id, initial, timeout=5.0)

    events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    retrying = [e["retrying"] for e in events if e.get("retrying")]
    assert retrying[0] == {"attempt": 1, "last_error": "ConnectionError: flaky"}
    assert events[-1]["retrying"] is None
    mock_backend.clear_failure_plans()


def test_no_progress_beyond_stall_timeout_fails_stalled(
    snapshot, settings, tmp_path, monkeypatch
):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "DOWNLOAD_STALL_TIMEOUT", 0.3)
    mock_backend.set_failure_plan(
        "Qwen/Qwen3.5-4B", [ConnectionError(f"reset {i}") for i in range(10_000)]
    )

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        return await _drain_until_terminal(row.id, initial, timeout=10.0)

    events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.FAILED
    assert events[-1]["fail_reason"] == "stalled"
    assert events[-1]["fail_detail"].startswith("ConnectionError: reset")
    assert sum(1 for e in events if e.get("retrying")) > 3
    mock_backend.clear_failure_plans()


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (OSError(errno.ENOSPC, "No space left on device"), "disk_full"),
        (OSError(errno.EROFS, "Read-only file system"), "disk_unwritable"),
        (OSError(errno.EACCES, "Permission denied"), "disk_unwritable"),
        (AccessDeniedError("403 Forbidden"), "access_denied"),
    ],
)
def test_start_download_permanent_errors_fail_without_retry(
    snapshot, settings, tmp_path, error, reason
):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    mock_backend.set_failure_plan("Qwen/Qwen3.5-4B", [error, ConnectionError("unused")])

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        return await _drain_until_terminal(row.id, initial)

    events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.FAILED
    assert events[-1]["fail_reason"] == reason
    assert events[-1]["fail_detail"] == f"{type(error).__name__}: {error}"
    assert not any(e.get("retrying") for e in events)
    mock_backend.clear_failure_plans()


def test_start_download_repo_not_found_is_access_denied(snapshot, settings, tmp_path, monkeypatch):
    def not_found(repo_id, token, revision=None):
        raise FileNotFoundError(repo_id)

    monkeypatch.setattr(mock_backend, "list_files", not_found)
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        return await _drain_until_terminal(row.id, initial)

    events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.FAILED
    assert events[-1]["fail_reason"] == "access_denied"
    assert events[-1]["fail_detail"] == "FileNotFoundError: Qwen/Qwen3.5-4B"
    assert not any(e.get("retrying") for e in events)


def test_start_download_gated_sets_awaiting_token(snapshot, settings, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    recipe = next(r for r in snapshot.recipes if r.id == "meta-llama/llama-3.1-8b-instruct")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status,
                "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total,
            }
        return await _drain_until_terminal(row.id, initial)

    events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.AWAITING_TOKEN


def _make_session_factory(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine, expire_on_commit=False)


def test_cancel_marks_canceled_and_stops_task(snapshot, settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
        with session_factory() as db:
            canceled = service.cancel(db, row.id)
        return canceled

    canceled = asyncio.run(scenario())
    assert canceled.status == DownloadStatus.CANCELED


def test_cancel_unknown_id_raises(tmp_path):
    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        with pytest.raises(service.DownloadNotFoundError):
            service.cancel(db, "does-not-exist")


def test_retry_after_failure_resumes_and_completes(snapshot, settings, tmp_path, monkeypatch):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "DOWNLOAD_STALL_TIMEOUT", 0.2)
    mock_backend.set_failure_plan(
        "Qwen/Qwen3.5-4B", [ConnectionError(str(i)) for i in range(10_000)]
    )

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status, "bytes_done": row.bytes_done, "bytes_total": row.bytes_total,
            }
        await _drain_until_terminal(row.id, initial, timeout=10.0)
        mock_backend.clear_failure_plans()
        with session_factory() as db:
            retried = service.retry(db, session_factory, settings, row.id)
            assert retried.fail_detail is None
            retry_initial = {
                "status": retried.status,
                "bytes_done": retried.bytes_done,
                "bytes_total": retried.bytes_total,
            }
        return row.id, await _drain_until_terminal(row.id, retry_initial, timeout=5.0)

    download_id, events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    with session_factory() as db:
        final = db.get(Download, download_id)
        assert final.bytes_done == 6144


def test_retry_when_not_failed_or_canceled_raises(snapshot, settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status, "bytes_done": row.bytes_done, "bytes_total": row.bytes_total,
            }
        await _drain_until_terminal(row.id, initial)
        return row.id

    download_id = asyncio.run(scenario())
    with session_factory() as db:
        with pytest.raises(service.InvalidStateError):
            service.retry(db, session_factory, settings, download_id)


def test_submit_token_resumes_gated_download(snapshot, settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "meta-llama/llama-3.1-8b-instruct")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {
                "status": row.status, "bytes_done": row.bytes_done, "bytes_total": row.bytes_total,
            }
        await _drain_until_terminal(row.id, initial)
        with session_factory() as db:
            resumed = service.submit_token(
                db, session_factory, settings, row.id, "hf_valid_token"
            )
            resumed_initial = {
                "status": resumed.status,
                "bytes_done": resumed.bytes_done,
                "bytes_total": resumed.bytes_total,
            }
        return row.id, await _drain_until_terminal(row.id, resumed_initial, timeout=5.0)

    download_id, events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.COMPLETED


def test_register_local_missing_config_raises(snapshot, settings, tmp_path):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    local_dir = tmp_path / "local-model"
    local_dir.mkdir()
    (local_dir / "model.safetensors").write_bytes(b"0")
    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        with pytest.raises(service.LocalPathIntegrityError) as excinfo:
            service.register_local(db, settings, recipe, "default", str(local_dir))
    assert "config.json" in excinfo.value.missing


def test_register_local_missing_weights_raises(snapshot, settings, tmp_path):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    local_dir = tmp_path / "local-model-2"
    local_dir.mkdir()
    (local_dir / "config.json").write_text("{}")
    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        with pytest.raises(service.LocalPathIntegrityError) as excinfo:
            service.register_local(db, settings, recipe, "default", str(local_dir))
    assert any("safetensors" in m for m in excinfo.value.missing)


def test_register_local_success(snapshot, settings, tmp_path):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    local_dir = tmp_path / "local-model-3"
    local_dir.mkdir()
    (local_dir / "config.json").write_text("{}")
    (local_dir / "model.safetensors").write_bytes(b"0")
    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        row = service.register_local(db, settings, recipe, "default", str(local_dir))
    assert row.status == DownloadStatus.COMPLETED
    assert row.source == "local"
    assert row.repo_id == str(local_dir)


def test_redownload_wipes_dir_and_completes_again(snapshot, settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", "hf_keepme"
            )
            initial = {
                "status": row.status, "bytes_done": row.bytes_done, "bytes_total": row.bytes_total,
            }
        await _drain_until_terminal(row.id, initial)
        dest = tmp_path / "models" / "qwen/qwen3.5-4b" / "default"
        (dest / "corrupt.bin").write_bytes(b"garbage")
        with session_factory() as db:
            again = service.redownload(db, session_factory, settings, row.id)
            token_after = again.hf_token_encrypted
            redl_initial = {
                "status": again.status, "bytes_done": again.bytes_done,
                "bytes_total": again.bytes_total,
            }
        events = await _drain_until_terminal(row.id, redl_initial, timeout=5.0)
        return row.id, events, token_after, dest

    download_id, events, token_after, dest = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    assert token_after is not None
    assert not (dest / "corrupt.bin").exists()
    assert (dest / "config.json").is_file()
    with session_factory() as db:
        final = db.get(Download, download_id)
        assert final.status == DownloadStatus.COMPLETED


def test_redownload_local_source_raises(snapshot, settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    local_dir = tmp_path / "local-model"
    local_dir.mkdir()
    (local_dir / "config.json").write_text("{}")
    (local_dir / "model.safetensors").write_bytes(b"0")
    with session_factory() as db:
        row = service.register_local(db, settings, recipe, "default", str(local_dir))
        with pytest.raises(service.InvalidStateError):
            service.redownload(db, session_factory, settings, row.id)
    assert (local_dir / "config.json").is_file()


def test_redownload_unknown_id_raises(tmp_path):
    session_factory = _make_session_factory(tmp_path)
    settings = Settings(mock_model_downloads=True, models_dir=tmp_path / "models")
    with session_factory() as db:
        with pytest.raises(service.DownloadNotFoundError):
            service.redownload(db, session_factory, settings, "does-not-exist")


def test_redownload_in_progress_status_raises(snapshot, settings, tmp_path):
    import time as _time
    import uuid as _uuid
    session_factory = _make_session_factory(tmp_path)
    row_id = _uuid.uuid4().hex
    now = int(_time.time())
    with session_factory() as db:
        db.add(Download(
            id=row_id, recipe_id="qwen/qwen3.5-4b", variant_name="default", source="hf",
            repo_id="Qwen/Qwen3.5-4B", dest_path=str(tmp_path / "models" / "x"),
            status=DownloadStatus.DOWNLOADING, fail_reason=None, retry_count=0,
            bytes_done=0, bytes_total=0, hf_token_encrypted=None,
            created_at=now, updated_at=now,
        ))
        db.commit()
        with pytest.raises(service.InvalidStateError):
            service.redownload(db, session_factory, settings, row_id)


def test_resume_interrupted_restarts_downloads_left_in_progress(snapshot, settings, tmp_path):
    import time
    import uuid

    session_factory = _make_session_factory(tmp_path)
    now = int(time.time())
    ids = {}
    with session_factory() as db:
        for status in (DownloadStatus.DOWNLOADING, DownloadStatus.PENDING, DownloadStatus.CANCELED):
            row = Download(
                id=uuid.uuid4().hex, recipe_id="qwen/qwen3.5-4b", variant_name="default",
                source="hf", repo_id="Qwen/Qwen3.5-4B",
                dest_path=str(settings.models_dir / "qwen/qwen3.5-4b" / "default"),
                status=status, fail_reason=None, retry_count=0, bytes_done=10,
                bytes_total=6144, hf_token_encrypted=None, created_at=now, updated_at=now,
            )
            db.add(row)
            ids[status] = row.id
        db.commit()

    async def scenario():
        service.resume_interrupted(session_factory, settings)
        for _ in range(100):
            await asyncio.sleep(0.05)
            with session_factory() as db:
                states = {s: db.get(Download, i).status for s, i in ids.items()}
            if states[DownloadStatus.DOWNLOADING] == states[DownloadStatus.PENDING] == (
                DownloadStatus.COMPLETED
            ):
                return states
        return states

    states = asyncio.run(scenario())
    assert states[DownloadStatus.DOWNLOADING] == DownloadStatus.COMPLETED
    assert states[DownloadStatus.PENDING] == DownloadStatus.COMPLETED
    assert states[DownloadStatus.CANCELED] == DownloadStatus.CANCELED



class _HangingBackend:
    def __init__(self):
        self.aborts = 0

    def list_files(self, repo_id, token, revision=None):
        return [RemoteFile(name="model.safetensors", size=4096)], None

    def download_file(self, repo_id, file, dest_dir, token, on_progress, abort=None, revision=None):
        from app.models.backends.base import DownloadAbortedError

        assert abort is not None
        if not abort.wait(timeout=10):
            raise AssertionError("abort was never set")
        self.aborts += 1
        raise DownloadAbortedError(file.name)


def test_stalled_download_is_aborted_retried_and_finally_fails_stalled(
    snapshot, settings, tmp_path, monkeypatch
):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    backend = _HangingBackend()
    monkeypatch.setattr(service, "_select_backend", lambda settings, source: backend)
    monkeypatch.setattr(service, "PROGRESS_POLL_SECONDS", 0.02)
    monkeypatch.setattr(service, "STALL_SECONDS", 0.1)
    monkeypatch.setattr(service, "DOWNLOAD_STALL_TIMEOUT", 0.8)

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {"status": row.status, "bytes_done": 0, "bytes_total": 0}
        return row.id, await _drain_until_terminal(row.id, initial, timeout=10.0)

    download_id, events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.FAILED
    assert events[-1]["fail_reason"] == "stalled"
    assert "no data received" in events[-1]["fail_detail"]
    assert backend.aborts >= 2
    retrying = [e["retrying"] for e in events if e.get("retrying")]
    assert "no data received" in retrying[0]["last_error"]


def test_cancel_aborts_the_running_download(snapshot, settings, tmp_path, monkeypatch):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    backend = _HangingBackend()
    monkeypatch.setattr(service, "_select_backend", lambda settings, source: backend)
    monkeypatch.setattr(service, "PROGRESS_POLL_SECONDS", 0.02)

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
        await asyncio.sleep(0.2)
        with session_factory() as db:
            service.cancel(db, row.id)
        for _ in range(100):
            await asyncio.sleep(0.02)
            if backend.aborts:
                break

    asyncio.run(scenario())
    assert backend.aborts == 1


class _ExtraFilesBackend:
    @staticmethod
    def list_files(repo_id, token, revision=None):
        return [
            RemoteFile(name="config.json", size=10),
            RemoteFile(name="model.safetensors", size=20),
            RemoteFile(name="pytorch_model.bin", size=30),
            RemoteFile(name="README.md", size=40),
        ], None

    @staticmethod
    def probe(repo_id, file, token, revision):
        pass

    @staticmethod
    def download_file(repo_id, file, dest_dir, token, on_progress, abort=None, revision=None):
        dest_dir.mkdir(parents=True, exist_ok=True)
        (dest_dir / file.name).write_bytes(b"0" * file.size)


def test_precheck_counts_only_selected_files(snapshot, settings, monkeypatch):
    monkeypatch.setattr(service, "_select_backend", lambda s, src: _ExtraFilesBackend)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    assert precheck(settings, recipe, "default", "hf", token=None).total_bytes == 30


def test_download_skips_files_filtered_by_select_files(snapshot, settings, tmp_path, monkeypatch):
    session_factory = _make_session_factory(tmp_path)
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_select_backend", lambda s, src: _ExtraFilesBackend)

    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", "hf", None
            )
            initial = {"status": row.status, "bytes_done": 0, "bytes_total": 0}
        return await _drain_until_terminal(row.id, initial)

    events = asyncio.run(scenario())
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    assert events[-1]["bytes_total"] == 30
    dest = settings.models_dir / "qwen/qwen3.5-4b" / "default"
    assert sorted(p.name for p in dest.iterdir()) == ["config.json", "model.safetensors"]


def _write_index(local_dir: Path, name: str, shards: list[str]) -> None:
    weight_map = {f"layer.{i}": shard for i, shard in enumerate(shards)}
    (local_dir / name).write_text(json.dumps({"weight_map": weight_map}))


def test_check_weights_ok_with_complete_shards(tmp_path):
    (tmp_path / "config.json").write_text("{}")
    _write_index(tmp_path, "model.safetensors.index.json", ["a.safetensors", "b.safetensors"])
    (tmp_path / "a.safetensors").write_bytes(b"0")
    (tmp_path / "b.safetensors").write_bytes(b"0")
    assert service.check_weights(tmp_path) == service.WeightCheck(state="ok", missing=[])


def test_check_weights_incomplete_lists_missing_shards(tmp_path):
    (tmp_path / "config.json").write_text("{}")
    _write_index(tmp_path, "model.safetensors.index.json", ["a.safetensors", "b.safetensors"])
    (tmp_path / "a.safetensors").write_bytes(b"0")
    check = service.check_weights(tmp_path)
    assert check.state == "incomplete"
    assert check.missing == ["b.safetensors"]


def test_check_weights_index_alone_is_incomplete(tmp_path):
    (tmp_path / "config.json").write_text("{}")
    _write_index(tmp_path, "model.safetensors.index.json", ["a.safetensors"])
    assert service.check_weights(tmp_path).state == "incomplete"


def test_check_weights_any_complete_index_group_is_ok(tmp_path):
    (tmp_path / "config.json").write_text("{}")
    _write_index(tmp_path, "model.safetensors.index.json", ["a.safetensors"])
    _write_index(tmp_path, "consolidated.safetensors.index.json", ["c.safetensors"])
    (tmp_path / "a.safetensors").write_bytes(b"0")
    assert service.check_weights(tmp_path).state == "ok"


def test_check_weights_empty_when_no_weights(tmp_path):
    (tmp_path / "config.json").write_text("{}")
    assert service.check_weights(tmp_path).state == "empty"
    assert service.check_weights(tmp_path / "missing-dir").state == "empty"


def test_check_weights_missing_config_is_incomplete(tmp_path):
    (tmp_path / "model.safetensors").write_bytes(b"0")
    check = service.check_weights(tmp_path)
    assert check.state == "incomplete"
    assert check.missing == ["config.json"]


def test_register_local_rejects_incomplete_shards(snapshot, settings, tmp_path):
    recipe = next(r for r in snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    local_dir = tmp_path / "sharded"
    local_dir.mkdir()
    (local_dir / "config.json").write_text("{}")
    _write_index(local_dir, "model.safetensors.index.json", ["a.safetensors", "b.safetensors"])
    (local_dir / "a.safetensors").write_bytes(b"0")
    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        with pytest.raises(service.LocalPathIntegrityError) as excinfo:
            service.register_local(db, settings, recipe, "default", str(local_dir))
    assert excinfo.value.missing == ["b.safetensors"]


class _RecordingBackend:
    def __init__(self, files=None, commit="c0ffee", probe_error=None):
        import threading

        self.files = files or [RemoteFile(name="model.safetensors", size=8)]
        self.commit = commit
        self.probe_error = probe_error
        self.listed: list[tuple] = []
        self.downloaded: list[tuple] = []
        self.running = 0
        self.max_running = 0
        self.gate = threading.Event()
        self.gate.set()

    def list_files(self, repo_id, token, revision=None):
        self.listed.append((repo_id, token, revision))
        return self.files, revision or self.commit

    def probe(self, repo_id, file, token, revision):
        self.probed = file.name
        if self.probe_error is not None:
            raise self.probe_error

    def download_file(self, repo_id, file, dest_dir, token, on_progress, abort=None,
                      revision=None):
        self.running += 1
        self.max_running = max(self.max_running, self.running)
        try:
            self.downloaded.append((repo_id, file.name, token, revision))
            self.gate.wait(timeout=5)
            dest_dir.mkdir(parents=True, exist_ok=True)
            (dest_dir / file.name).write_bytes(b"0" * file.size)
        finally:
            self.running -= 1


def _recipe(snapshot, recipe_id="qwen/qwen3.5-4b"):
    return next(r for r in snapshot.recipes if r.id == recipe_id)


@pytest.mark.parametrize(
    ("error", "access"),
    [(None, "accessible"), (AccessDeniedError("401"), "denied"),
     (ConnectionError("dns"), "unknown")],
)
def test_precheck_reports_access_from_one_byte_probe(
    snapshot, settings, monkeypatch, error, access
):
    backend = _RecordingBackend(probe_error=error)
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)
    assert precheck(settings, _recipe(snapshot), "default", "hf", token=None).access == access


def test_precheck_probes_the_weights_not_the_first_file(snapshot, settings, monkeypatch):
    backend = _RecordingBackend(files=[
        RemoteFile(name="LICENSE.txt", size=7712),
        RemoteFile(name="model.safetensors", size=2_000_000),
        RemoteFile(name="config.json", size=900),
    ])
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)
    precheck(settings, _recipe(snapshot), "default", "hf", token=None)
    assert backend.probed == "model.safetensors"


def test_mock_precheck_is_accessible(snapshot, settings):
    assert precheck(settings, _recipe(snapshot), "default", "hf", token=None).access == (
        "accessible"
    )


def _start_and_drain(session_factory, settings, recipe, token=None, source="hf"):
    async def scenario():
        with session_factory() as db:
            row = service.start_download(
                db, session_factory, settings, recipe, "default", source, token
            )
            initial = {"status": row.status, "bytes_done": 0, "bytes_total": 0}
        return row.id, await _drain_until_terminal(row.id, initial)

    return asyncio.run(scenario())


def test_download_uses_global_token_when_none_given(snapshot, settings, tmp_path, monkeypatch):
    from app.parameters import service as parameters_service

    session_factory = _make_session_factory(tmp_path)
    backend = _RecordingBackend()
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)
    with session_factory() as db:
        parameters_service.update_parameters(
            db, settings, {"hf_token": "hf_global_token", "modelscope_token": "ms_global"}
        )
    dest = settings.models_dir / "qwen/qwen3.5-4b" / "default"
    for kwargs in ({}, {"token": "hf_explicit"}, {"source": "modelscope"}):
        shutil.rmtree(dest, ignore_errors=True)
        _start_and_drain(session_factory, settings, _recipe(snapshot), **kwargs)
    assert [t for _, _, t, _ in backend.downloaded] == [
        "hf_global_token", "hf_explicit", "ms_global",
    ]


def test_download_pins_listed_commit_and_reuses_it_on_retry(
    snapshot, settings, tmp_path, monkeypatch
):
    session_factory = _make_session_factory(tmp_path)
    backend = _RecordingBackend(commit="abc123")
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)
    download_id, events = _start_and_drain(session_factory, settings, _recipe(snapshot))
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    with session_factory() as db:
        assert db.get(Download, download_id).revision == "abc123"
    assert backend.listed[0][2] is None
    assert backend.downloaded[0][3] == "abc123"

    backend.commit = "newer"
    with session_factory() as db:
        db.get(Download, download_id).status = DownloadStatus.FAILED
        db.commit()

    async def again():
        with session_factory() as db:
            row = service.retry(db, session_factory, settings, download_id)
            initial = {"status": row.status, "bytes_done": 0, "bytes_total": 0}
        return await _drain_until_terminal(download_id, initial)

    asyncio.run(again())
    assert backend.listed[-1][2] == "abc123"
    with session_factory() as db:
        assert db.get(Download, download_id).revision == "abc123"


def test_existing_file_with_wrong_sha256_is_refetched(snapshot, settings, tmp_path, monkeypatch):
    import hashlib

    session_factory = _make_session_factory(tmp_path)
    good = hashlib.sha256(b"0" * 8).hexdigest()
    backend = _RecordingBackend(files=[
        RemoteFile(name="ok.safetensors", size=8, sha256=good),
        RemoteFile(name="bad.safetensors", size=8, sha256=good),
        RemoteFile(name="config.json", size=8),
    ])
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)
    dest = settings.models_dir / "qwen/qwen3.5-4b" / "default"
    dest.mkdir(parents=True)
    (dest / "ok.safetensors").write_bytes(b"0" * 8)
    (dest / "bad.safetensors").write_bytes(b"x" * 8)
    (dest / "config.json").write_bytes(b"y" * 8)
    _, events = _start_and_drain(session_factory, settings, _recipe(snapshot))
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    assert [name for _, name, _, _ in backend.downloaded] == ["bad.safetensors"]
    assert (dest / "bad.safetensors").read_bytes() == b"0" * 8


def test_downloads_queue_one_at_a_time_with_positions(snapshot, settings, tmp_path, monkeypatch):
    session_factory = _make_session_factory(tmp_path)
    backend = _RecordingBackend()
    backend.gate.clear()
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)
    recipes = [_recipe(snapshot), _recipe(snapshot, "qwen/qwen3.5-27b"),
               _recipe(snapshot, "meta-llama/llama-3.1-8b-instruct")]

    async def scenario():
        rows = []
        for i, recipe in enumerate(recipes):
            with session_factory() as db:
                row = service.start_download(
                    db, session_factory, settings, recipe, "default", "hf", None
                )
                row.created_at += i
                db.commit()
                rows.append(row.id)
        await asyncio.sleep(0.1)
        with session_factory() as db:
            positions = [service.queue_position(db, db.get(Download, i)) for i in rows]
        initial = {"status": DownloadStatus.PENDING, "bytes_done": 0, "bytes_total": 0}
        third = asyncio.create_task(_drain_until_terminal(rows[2], initial, timeout=5))
        await asyncio.sleep(0)
        with session_factory() as db:
            service.cancel(db, rows[1])
            after_cancel = service.queue_position(db, db.get(Download, rows[2]))
        backend.gate.set()
        third_events = await third
        return rows, positions, after_cancel, third_events

    rows, positions, after_cancel, third_events = asyncio.run(scenario())
    assert positions == [None, 1, 2]
    assert after_cancel == 1
    assert any(e.get("queue_position") == 1 for e in third_events)
    assert third_events[-1]["status"] == DownloadStatus.COMPLETED
    assert backend.max_running == 1
    with session_factory() as db:
        assert db.get(Download, rows[1]).status == DownloadStatus.CANCELED
        assert db.get(Download, rows[0]).status == DownloadStatus.COMPLETED
    assert len(backend.downloaded) == 2


def test_queue_ties_in_the_same_second_follow_submission_order(settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        for download_id in ("ff" * 16, "00" * 16):
            db.add(Download(
                id=download_id, recipe_id="qwen/qwen3.5-4b", variant_name="default",
                source="hf", repo_id="Qwen/Qwen3.5-4B", dest_path=str(tmp_path / download_id),
                status=DownloadStatus.PENDING, fail_reason=None, retry_count=0, bytes_done=0,
                bytes_total=0, hf_token_encrypted=None, created_at=100, updated_at=100,
            ))
            db.commit()
        positions = [
            service.queue_position(db, db.get(Download, i)) for i in ("ff" * 16, "00" * 16)
        ]
        assert positions == [1, 2]
        assert service._queued_ids(db) == ["ff" * 16, "00" * 16]


def _completed_row(session_factory, settings, *, source="hf", dest=None):
    import time
    import uuid

    dest = dest or settings.models_dir / "qwen/qwen3.5-4b" / "default"
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "model.safetensors").write_bytes(b"0")
    now = int(time.time())
    with session_factory() as db:
        row = Download(
            id=uuid.uuid4().hex, recipe_id="qwen/qwen3.5-4b", variant_name="default",
            source=source, repo_id="Qwen/Qwen3.5-4B", dest_path=str(dest),
            status=DownloadStatus.COMPLETED, fail_reason=None, retry_count=0, bytes_done=1,
            bytes_total=1, hf_token_encrypted=None, created_at=now, updated_at=now,
        )
        db.add(row)
        db.commit()
        return row.id, dest


def test_delete_download_removes_files_and_row(settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    download_id, dest = _completed_row(session_factory, settings)
    with session_factory() as db:
        service.delete_download(db, settings, download_id)
        assert db.get(Download, download_id) is None
    assert not dest.exists()


def test_delete_local_registration_keeps_files(settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    download_id, dest = _completed_row(
        session_factory, settings, source="local", dest=tmp_path / "elsewhere"
    )
    with session_factory() as db:
        service.delete_download(db, settings, download_id)
        assert db.get(Download, download_id) is None
    assert (dest / "model.safetensors").is_file()


def test_delete_refuses_paths_outside_models_dir(settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    download_id, dest = _completed_row(session_factory, settings, dest=tmp_path / "outside")
    with session_factory() as db:
        with pytest.raises(service.InvalidStateError):
            service.delete_download(db, settings, download_id)
    assert dest.exists()


def test_delete_in_use_lists_deployments(settings, tmp_path):
    from app.db.models import Deployment

    session_factory = _make_session_factory(tmp_path)
    download_id, dest = _completed_row(session_factory, settings)
    with session_factory() as db:
        db.add(Deployment(
            id="dep1", recipe_id="qwen/qwen3.5-4b", variant_name="default",
            model_path=str(dest), port=8100, served_model_name="qwen-4b",
            engine_overrides=None, gpu_indices="[0]", api_key_encrypted="x",
            container_id=None, container_name=None, image_tag="v0.25.0", status="stopped",
            error_key=None, error_params=None, failure_log=None, failed_at=None,
            smoke_result=None, started_at=None, created_at=1, updated_at=1,
        ))
        db.commit()
        with pytest.raises(service.DownloadInUseError) as excinfo:
            service.delete_download(db, settings, download_id)
    assert excinfo.value.deployments == [
        {"id": "dep1", "served_model_name": "qwen-4b", "status": "stopped"}
    ]
    assert dest.exists()


def test_delete_in_progress_raises(settings, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    download_id, _ = _completed_row(session_factory, settings)
    with session_factory() as db:
        db.get(Download, download_id).status = DownloadStatus.DOWNLOADING
        db.commit()
        with pytest.raises(service.InvalidStateError):
            service.delete_download(db, settings, download_id)


def test_custom_entry_revision_is_listed_and_pinned_as_commit(settings, tmp_path, monkeypatch):
    from app.db.models import CustomModel
    from app.recipes import custom

    session_factory = _make_session_factory(tmp_path)
    with session_factory() as db:
        row = CustomModel(
            id="c1", name="Mine", source="hf", repo_id="me/model", revision="v1",
            local_path=None, context_length=None, vram_reference_gb=None, created_at=1,
        )
        db.add(row)
        db.commit()
        recipe = custom.to_recipe(row)
    backend = _RecordingBackend(commit="d" * 40)
    backend.list_files = lambda repo_id, token, revision=None: (
        backend.listed.append((repo_id, token, revision)) or (backend.files, "d" * 40)
    )
    monkeypatch.setattr(service, "_select_backend", lambda s, src: backend)

    assert precheck(settings, recipe, "default", "hf", None, revision="v1").access == (
        "accessible"
    )
    download_id, events = _start_and_drain(session_factory, settings, recipe)
    assert events[-1]["status"] == DownloadStatus.COMPLETED
    assert [r for _, _, r in backend.listed] == ["v1", "v1"]
    assert backend.downloaded[0][3] == "d" * 40
    with session_factory() as db:
        assert db.get(Download, download_id).revision == "d" * 40


def test_stale_done_callback_of_replaced_task_is_ignored(monkeypatch, tmp_path):
    session_factory = _make_session_factory(tmp_path)
    dispatched = []
    monkeypatch.setattr(service, "_dispatch", lambda *a: dispatched.append(a))
    monkeypatch.setattr(service, "_tasks", {})
    monkeypatch.setattr(service, "_active_id", None)

    async def scenario():
        async def noop():
            return None

        old = asyncio.create_task(noop())
        new = asyncio.create_task(noop())
        await old
        await new
        service._tasks["d1"] = new
        service._active_id = "d1"
        service._on_run_done(old, "d1", session_factory, Settings())
        return new

    new = asyncio.run(scenario())
    assert service._tasks == {"d1": new}
    assert service._active_id == "d1"
    assert dispatched == []


def test_open_subscription_registered_before_snapshot_does_not_lose_terminal_event(monkeypatch):
    monkeypatch.setattr(service, "_subscribers", defaultdict(list))

    async def scenario():
        queue = service.open_subscription("d1")
        await service._publish("d1", {"status": DownloadStatus.COMPLETED})
        initial = {"status": DownloadStatus.DOWNLOADING}
        return [chunk async for chunk in service.subscribe("d1", initial, queue)]

    chunks = asyncio.run(asyncio.wait_for(scenario(), timeout=2))
    assert len(chunks) == 2
    assert '"downloading"' in chunks[0]
    assert '"completed"' in chunks[1]


def _add_deployment(session_factory, dest, status):
    from app.db.models import Deployment

    with session_factory() as db:
        db.add(Deployment(
            id="dep1", recipe_id="other/recipe", variant_name="default",
            model_path=str(dest), port=8100, served_model_name="qwen-4b",
            engine_overrides=None, gpu_indices="[0]", api_key_encrypted="x",
            container_id="cid", container_name=None, image_tag="v0.25.0", status=status,
            error_key=None, error_params=None, started_at=None, created_at=1, updated_at=1,
        ))
        db.commit()


@pytest.mark.parametrize("status", ["running", "checking_health", "stopping"])
def test_redownload_refused_while_a_live_deployment_uses_the_files(settings, tmp_path, status):
    session_factory = _make_session_factory(tmp_path)
    download_id, dest = _completed_row(session_factory, settings)
    _add_deployment(session_factory, dest, status)
    with session_factory() as db:
        with pytest.raises(service.DownloadInUseError) as excinfo:
            service.redownload(db, session_factory, settings, download_id)
        assert db.get(Download, download_id).status == DownloadStatus.COMPLETED
    assert excinfo.value.deployments == [
        {"id": "dep1", "served_model_name": "qwen-4b", "status": status}
    ]
    assert (dest / "model.safetensors").is_file()


@pytest.mark.parametrize("status", ["stopped", "failed"])
def test_redownload_can_repair_weights_of_a_settled_deployment(
    settings, tmp_path, status, monkeypatch
):
    session_factory = _make_session_factory(tmp_path)
    download_id, dest = _completed_row(session_factory, settings)
    _add_deployment(session_factory, dest, status)
    monkeypatch.setattr(service, "_dispatch", lambda *a: None)
    with session_factory() as db:
        row = service.redownload(db, session_factory, settings, download_id)
        assert row.status == DownloadStatus.PENDING
    assert not dest.exists()


@pytest.mark.parametrize("source", ["hf", "local"])
def test_cancel_after_completion_keeps_the_download(settings, tmp_path, source):
    session_factory = _make_session_factory(tmp_path)
    download_id, _ = _completed_row(session_factory, settings, source=source)
    with session_factory() as db:
        with pytest.raises(service.InvalidStateError):
            service.cancel(db, download_id)
        assert db.get(Download, download_id).status == DownloadStatus.COMPLETED


@pytest.mark.parametrize("status", [DownloadStatus.FAILED, DownloadStatus.CANCELED])
def test_cancel_can_still_dismiss_an_unfinished_download(settings, tmp_path, status):
    session_factory = _make_session_factory(tmp_path)
    download_id, _ = _completed_row(session_factory, settings)
    with session_factory() as db:
        db.get(Download, download_id).status = status
        db.commit()
        assert service.cancel(db, download_id).status == DownloadStatus.CANCELED
