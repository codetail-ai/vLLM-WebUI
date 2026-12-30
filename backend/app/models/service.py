import asyncio
import errno
import hashlib
import json
import re
import shutil
import threading
import time
import uuid
from collections import defaultdict
from collections.abc import AsyncGenerator
from contextlib import suppress
from pathlib import Path
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import and_, func, literal_column, or_, select
from sqlalchemy.orm import Session, sessionmaker

from app import i18n_keys
from app.config import Settings
from app.db.models import CustomModel, Deployment, Download
from app.models import crypto
from app.models.backends import huggingface, mock, modelscope
from app.models.backends.base import (
    AccessDeniedError,
    GatedRepoError,
    RemoteFile,
    select_files,
)
from app.models.statuses import DownloadStatus
from app.recipes.models import Recipe


class ModelScopeUnavailableError(Exception):
    pass


class PrecheckResult(BaseModel):
    repo_id: str
    total_bytes: int
    free_bytes: int
    fits: bool
    access: Literal["accessible", "denied", "unknown"]


def _select_backend(settings: Settings, source: str):
    if settings.mock_model_downloads:
        return mock
    return {"hf": huggingface, "modelscope": modelscope}[source]


def resolve_repo_id(recipe: Recipe, variant_name: str, source: str) -> str:
    variant = next(v for v in recipe.variants if v.name == variant_name)
    if source == "modelscope":
        if variant.modelscope_id is None:
            raise ModelScopeUnavailableError(variant_name)
        return variant.modelscope_id
    return variant.model_id


def global_token(db: Session, settings: Settings, source: str) -> str | None:
    from app.parameters.service import effective_settings

    effective = effective_settings(db, settings)
    return (effective.modelscope_token if source == "modelscope" else effective.hf_token) or None


_COMMIT_SHA = re.compile(r"[0-9a-f]{40}")


def requested_revision(db: Session, recipe_id: str) -> str | None:
    from app.recipes.custom import CUSTOM_PREFIX, is_custom

    if not is_custom(recipe_id):
        return None
    row = db.get(CustomModel, recipe_id.removeprefix(CUSTOM_PREFIX))
    return row.revision if row is not None else None


def _probe_access(
    backend, repo_id: str, files: list[RemoteFile], token: str | None, revision: str | None
) -> str:
    if not files:
        return "unknown"
    try:
        backend.probe(repo_id, max(files, key=lambda f: f.size), token, revision)
    except (AccessDeniedError, GatedRepoError):
        return "denied"
    except Exception:
        return "unknown"
    return "accessible"


def precheck(
    settings: Settings, recipe: Recipe, variant_name: str, source: str, token: str | None,
    revision: str | None = None,
) -> PrecheckResult:
    settings.models_dir.mkdir(parents=True, exist_ok=True)
    repo_id = resolve_repo_id(recipe, variant_name, source)
    backend = _select_backend(settings, source)
    listed, revision = backend.list_files(repo_id, token, revision)
    files = select_files(listed)
    total = sum(f.size for f in files)
    free = shutil.disk_usage(settings.models_dir).free
    return PrecheckResult(
        repo_id=repo_id, total_bytes=total, free_bytes=free, fits=free >= total,
        access=_probe_access(backend, repo_id, files, token, revision),
    )


RETRY_BACKOFF_INITIAL_SECONDS = 2.0
RETRY_BACKOFF_MAX_SECONDS = 60.0
DOWNLOAD_STALL_TIMEOUT = 15 * 60.0
FAIL_DETAIL_MAX_CHARS = 500
PROGRESS_POLL_SECONDS = 1.0
STALL_SECONDS = 60.0
TERMINAL_STATUSES = {
    DownloadStatus.COMPLETED, DownloadStatus.FAILED,
    DownloadStatus.CANCELED, DownloadStatus.AWAITING_TOKEN,
}

_DISK_FULL_ERRNOS = {errno.ENOSPC, errno.EDQUOT}
_DISK_UNWRITABLE_ERRNOS = {errno.EROFS, errno.EACCES, errno.EPERM}

_tasks: dict[str, asyncio.Task] = {}
_subscribers: dict[str, list[asyncio.Queue]] = defaultdict(list)
_active_id: str | None = None


def _update(session_factory: sessionmaker[Session], download_id: str, **fields) -> None:
    with session_factory() as db:
        row = db.get(Download, download_id)
        for key, value in fields.items():
            setattr(row, key, value)
        row.updated_at = int(time.time())
        db.commit()


async def _publish(download_id: str, event: dict) -> None:
    for queue in list(_subscribers.get(download_id, [])):
        await queue.put(event)


def _dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for f in path.rglob("*"):
        try:
            if f.is_file():
                total += f.stat().st_size
        except FileNotFoundError:
            pass
    return total


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def _already_downloaded(path: Path, file: RemoteFile) -> bool:
    if not path.is_file() or path.stat().st_size != file.size:
        return False
    return file.sha256 is None or _sha256(path) == file.sha256.lower()


_ROWID = literal_column("downloads.rowid")


def _queued_ids(db: Session) -> list[str]:
    return list(db.scalars(
        select(Download.id)
        .where(Download.status == DownloadStatus.PENDING)
        .order_by(Download.created_at, _ROWID)
    ).all())


def queue_position(db: Session, row: Download) -> int | None:
    if row.status != DownloadStatus.PENDING or row.id == _active_id:
        return None
    rowid = db.scalar(select(_ROWID).where(Download.id == row.id))
    ahead = db.scalar(
        select(func.count()).select_from(Download).where(
            Download.status == DownloadStatus.PENDING,
            Download.id != (_active_id or ""),
            or_(
                Download.created_at < row.created_at,
                and_(Download.created_at == row.created_at, _ROWID < rowid),
            ),
        )
    )
    return ahead + 1


def _publish_queue(db: Session) -> None:
    position = 0
    for download_id in _queued_ids(db):
        if download_id == _active_id:
            current = None
        else:
            position += 1
            current = position
        row = db.get(Download, download_id)
        event = {
            "status": DownloadStatus.PENDING, "bytes_done": row.bytes_done,
            "bytes_total": row.bytes_total, "fail_reason": None, "fail_detail": None,
            "retrying": None, "queue_position": current,
        }
        for queue in list(_subscribers.get(download_id, [])):
            queue.put_nowait(event)


def _dispatch(session_factory: sessionmaker[Session], settings: Settings) -> None:
    global _active_id
    current = _tasks.get(_active_id) if _active_id else None
    if (
        current is not None and not current.done()
        and current.get_loop() is asyncio.get_running_loop()
    ):
        return
    with session_factory() as db:
        queued = _queued_ids(db)
        _active_id = queued[0] if queued else None
        if _active_id is not None:
            download_id = _active_id
            task = asyncio.create_task(_run(download_id, session_factory, settings))
            _tasks[download_id] = task
            task.add_done_callback(
                lambda t: _on_run_done(t, download_id, session_factory, settings)
            )
        _publish_queue(db)


def _on_run_done(
    task: asyncio.Task, download_id: str,
    session_factory: sessionmaker[Session], settings: Settings,
) -> None:
    global _active_id
    if _tasks.get(download_id) is not task:
        return
    del _tasks[download_id]
    if _active_id != download_id:
        return
    _active_id = None
    with session_factory() as db:
        row = db.get(Download, download_id)
        in_progress = row is not None and row.status in (
            DownloadStatus.PENDING, DownloadStatus.DOWNLOADING
        )
        if task.cancelled():
            if in_progress:
                return
        elif task.exception() is not None and in_progress:
            row.status = DownloadStatus.FAILED
            row.fail_detail = _detail(task.exception())
            row.updated_at = int(time.time())
            db.commit()
    _dispatch(session_factory, settings)


def _detail(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {exc}"[:FAIL_DETAIL_MAX_CHARS]


def _permanent_reason(exc: BaseException) -> str | None:
    if isinstance(exc, AccessDeniedError):
        return i18n_keys.DOWNLOAD_ACCESS_DENIED
    if isinstance(exc, OSError) and exc.errno in _DISK_FULL_ERRNOS:
        return i18n_keys.DOWNLOAD_DISK_FULL
    if isinstance(exc, OSError) and exc.errno in _DISK_UNWRITABLE_ERRNOS:
        return i18n_keys.DOWNLOAD_DISK_UNWRITABLE
    return None


async def _download_with_progress(
    session_factory: sessionmaker[Session],
    download_id: str,
    backend,
    repo_id: str,
    file: RemoteFile,
    dest: Path,
    token: str | None,
    revision: str | None,
    total: int,
    completed_files: list[dict],
    pending_count: int,
    retry_state: dict,
) -> None:
    abort = threading.Event()
    task = asyncio.create_task(
        asyncio.to_thread(
            backend.download_file, repo_id, file, dest, token, lambda n: None, abort, revision
        )
    )
    last_bytes = -1
    last_change = time.monotonic()
    try:
        while True:
            try:
                await asyncio.wait_for(asyncio.shield(task), timeout=PROGRESS_POLL_SECONDS)
            except TimeoutError:
                on_disk = min(_dir_size(dest), total)
                if on_disk != last_bytes:
                    if 0 <= last_bytes < on_disk:
                        retry_state["retrying"] = None
                        retry_state["last_progress_at"] = time.monotonic()
                    last_bytes, last_change = on_disk, time.monotonic()
                elif time.monotonic() - last_change > STALL_SECONDS:
                    abort.set()
                    with suppress(Exception):
                        await task
                    raise DownloadStalledError(
                        f"no data received for {STALL_SECONDS:g}s ({file.name})"
                    ) from None
                _update(session_factory, download_id, bytes_done=on_disk)
                await _publish(
                    download_id,
                    {"status": DownloadStatus.DOWNLOADING, "bytes_done": on_disk,
                     "bytes_total": total,
                     "fail_reason": None, "fail_detail": None,
                     "retrying": retry_state["retrying"],
                     "current_file": {"name": file.name, "size": file.size},
                     "completed_files": list(completed_files), "pending_count": pending_count},
                )
                continue
            return
    finally:
        if not task.done():
            abort.set()
            task.add_done_callback(lambda t: t.cancelled() or t.exception())


class DownloadStalledError(Exception):
    ...


def open_subscription(download_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue()
    _subscribers[download_id].append(queue)
    return queue


def close_subscription(download_id: str, queue: asyncio.Queue) -> None:
    _subscribers[download_id].remove(queue)


async def subscribe(
    download_id: str, initial: dict, queue: asyncio.Queue | None = None
) -> AsyncGenerator[str, None]:
    if queue is None:
        queue = open_subscription(download_id)
    try:
        yield f"data: {json.dumps(initial)}\n\n"
        if initial.get("status") in TERMINAL_STATUSES:
            return
        while True:
            event = await queue.get()
            yield f"data: {json.dumps(event)}\n\n"
            if event.get("status") in TERMINAL_STATUSES:
                break
    finally:
        _subscribers[download_id].remove(queue)


async def _finish(
    session_factory: sessionmaker[Session],
    download_id: str,
    status: DownloadStatus,
    bytes_done: int,
    bytes_total: int,
    fail_reason: str | None = None,
    fail_detail: str | None = None,
) -> None:
    fields = {"status": status, "fail_reason": fail_reason, "fail_detail": fail_detail}
    if status == DownloadStatus.COMPLETED:
        fields["bytes_done"] = bytes_done
    _update(session_factory, download_id, **fields)
    await _publish(
        download_id,
        {"status": status, "bytes_done": bytes_done, "bytes_total": bytes_total,
         "fail_reason": fail_reason, "fail_detail": fail_detail, "retrying": None},
    )


async def _run(
    download_id: str, session_factory: sessionmaker[Session], settings: Settings
) -> None:
    with session_factory() as db:
        row = db.get(Download, download_id)
        source, repo_id, dest_path = row.source, row.repo_id, row.dest_path
        pinned = row.revision
        token = (
            crypto.decrypt_token(db, row.hf_token_encrypted) if row.hf_token_encrypted
            else global_token(db, settings, source)
        )

    backend = _select_backend(settings, source)
    dest = Path(dest_path)

    try:
        listed, revision = await asyncio.to_thread(backend.list_files, repo_id, token, pinned)
        files = select_files(listed)
    except GatedRepoError:
        await _finish(session_factory, download_id, DownloadStatus.AWAITING_TOKEN, 0, 0)
        return
    except Exception as exc:
        reason = (
            i18n_keys.DOWNLOAD_ACCESS_DENIED if isinstance(exc, FileNotFoundError)
            else i18n_keys.DOWNLOAD_NETWORK_INTERRUPTED
        )
        await _finish(
            session_factory, download_id, DownloadStatus.FAILED, 0, 0,
            fail_reason=reason, fail_detail=_detail(exc),
        )
        return

    total = sum(f.size for f in files)
    if not (pinned and _COMMIT_SHA.fullmatch(pinned)):
        revision = revision or pinned
    else:
        revision = pinned
    _update(
        session_factory, download_id,
        status=DownloadStatus.DOWNLOADING, bytes_total=total, fail_detail=None,
        revision=revision,
    )
    await _publish(
        download_id,
        {"status": DownloadStatus.DOWNLOADING, "bytes_done": 0, "bytes_total": total,
         "fail_reason": None, "fail_detail": None, "retrying": None,
         "current_file": None, "completed_files": [], "pending_count": len(files)},
    )

    retry_state: dict = {"retrying": None, "last_progress_at": time.monotonic()}
    completed_files: list[dict] = []
    for index, file in enumerate(files):
        existing = dest / file.name
        if await asyncio.to_thread(_already_downloaded, existing, file):
            completed_files.append({"name": file.name, "size": file.size})
            continue
        if existing.is_file() and existing.stat().st_size == file.size:
            existing.unlink()

        attempt = 0
        while True:
            try:
                await _download_with_progress(
                    session_factory, download_id, backend, repo_id, file, dest, token,
                    revision, total, completed_files, len(files) - index - 1, retry_state,
                )
                break
            except GatedRepoError:
                await _finish(
                    session_factory, download_id, DownloadStatus.AWAITING_TOKEN,
                    min(_dir_size(dest), total), total,
                )
                return
            except Exception as exc:
                done = min(_dir_size(dest), total)
                reason = _permanent_reason(exc)
                if reason is None and (
                    time.monotonic() - retry_state["last_progress_at"] >= DOWNLOAD_STALL_TIMEOUT
                ):
                    reason = i18n_keys.DOWNLOAD_STALLED
                if reason is not None:
                    await _finish(
                        session_factory, download_id, DownloadStatus.FAILED, done, total,
                        fail_reason=reason, fail_detail=_detail(exc),
                    )
                    return
                attempt += 1
                retry_state["retrying"] = {"attempt": attempt, "last_error": _detail(exc)}
                _update(session_factory, download_id, retry_count=attempt)
                await _publish(
                    download_id,
                    {"status": DownloadStatus.DOWNLOADING, "bytes_done": done,
                     "bytes_total": total, "fail_reason": None, "fail_detail": None,
                     "retrying": retry_state["retrying"],
                     "current_file": {"name": file.name, "size": file.size},
                     "completed_files": list(completed_files),
                     "pending_count": len(files) - index - 1},
                )
            await asyncio.sleep(min(
                RETRY_BACKOFF_INITIAL_SECONDS * 2 ** (attempt - 1), RETRY_BACKOFF_MAX_SECONDS
            ))

        completed_files.append({"name": file.name, "size": file.size})
        retry_state["retrying"] = None
        retry_state["last_progress_at"] = time.monotonic()
        done = min(_dir_size(dest), total)
        _update(session_factory, download_id, bytes_done=done)
        await _publish(
            download_id,
            {"status": DownloadStatus.DOWNLOADING, "bytes_done": done, "bytes_total": total,
             "fail_reason": None, "fail_detail": None, "retrying": None,
             "current_file": {"name": file.name, "size": file.size},
             "completed_files": list(completed_files), "pending_count": len(files) - index - 1},
        )

    await _finish(session_factory, download_id, DownloadStatus.COMPLETED, total, total)


def start_download(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    recipe: Recipe,
    variant_name: str,
    source: str,
    hf_token: str | None,
) -> Download:
    settings.models_dir.mkdir(parents=True, exist_ok=True)
    repo_id = resolve_repo_id(recipe, variant_name, source)
    dest = settings.models_dir / recipe.id / variant_name
    now = int(time.time())
    row = Download(
        id=uuid.uuid4().hex,
        recipe_id=recipe.id,
        variant_name=variant_name,
        source=source,
        repo_id=repo_id,
        dest_path=str(dest),
        status=DownloadStatus.PENDING,
        fail_reason=None,
        retry_count=0,
        bytes_done=0,
        bytes_total=0,
        hf_token_encrypted=crypto.encrypt_token(db, hf_token) if hf_token else None,
        revision=requested_revision(db, recipe.id),
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    _dispatch(session_factory, settings)
    return row


class DownloadNotFoundError(Exception):
    pass


class InvalidStateError(Exception):
    pass


class DownloadInUseError(Exception):
    def __init__(self, deployments: list[dict]) -> None:
        super().__init__("download is used by deployments")
        self.deployments = deployments


def _deployments_using(db: Session, row: Download) -> list[Deployment]:
    return list(db.scalars(
        select(Deployment).where(or_(
            Deployment.model_path == row.dest_path,
            and_(
                Deployment.recipe_id == row.recipe_id,
                Deployment.variant_name == row.variant_name,
            ),
        )).order_by(Deployment.created_at)
    ).all())


def _in_use(users: list[Deployment]) -> DownloadInUseError:
    return DownloadInUseError([
        {"id": d.id, "served_model_name": d.served_model_name, "status": d.status}
        for d in users
    ])


def cancel(db: Session, download_id: str) -> Download:
    row = db.get(Download, download_id)
    if row is None:
        raise DownloadNotFoundError(download_id)
    if row.status == DownloadStatus.COMPLETED:
        raise InvalidStateError(row.status)
    task = _tasks.get(download_id)
    if task is not None:
        task.cancel()
    queued = row.status == DownloadStatus.PENDING and download_id != _active_id
    row.status = DownloadStatus.CANCELED
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    if queued:
        for queue in list(_subscribers.get(download_id, [])):
            queue.put_nowait({
                "status": DownloadStatus.CANCELED, "bytes_done": row.bytes_done,
                "bytes_total": row.bytes_total, "fail_reason": None, "fail_detail": None,
                "retrying": None, "queue_position": None,
            })
        _publish_queue(db)
    return row


def retry(
    db: Session, session_factory: sessionmaker[Session], settings: Settings, download_id: str
) -> Download:
    row = db.get(Download, download_id)
    if row is None:
        raise DownloadNotFoundError(download_id)
    if row.status not in {DownloadStatus.FAILED, DownloadStatus.CANCELED}:
        raise InvalidStateError(row.status)
    row.status = DownloadStatus.PENDING
    row.fail_reason = None
    row.fail_detail = None
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    _dispatch(session_factory, settings)
    return row


def resume_interrupted(session_factory: sessionmaker[Session], settings: Settings) -> None:
    with session_factory() as db:
        rows = db.scalars(
            select(Download).where(Download.status == DownloadStatus.DOWNLOADING)
        ).all()
        for row in rows:
            if row.id not in _tasks:
                row.status = DownloadStatus.PENDING
        db.commit()
    _dispatch(session_factory, settings)


def redownload(
    db: Session, session_factory: sessionmaker[Session], settings: Settings, download_id: str
) -> Download:
    row = db.get(Download, download_id)
    if row is None:
        raise DownloadNotFoundError(download_id)
    if row.source == "local":
        raise InvalidStateError(row.source)
    if row.status not in {
        DownloadStatus.COMPLETED, DownloadStatus.FAILED, DownloadStatus.CANCELED
    }:
        raise InvalidStateError(row.status)
    from app.deployments.service import SETTLED_STATUSES

    users = [d for d in _deployments_using(db, row) if d.status not in SETTLED_STATUSES]
    if users:
        raise _in_use(users)
    task = _tasks.pop(download_id, None)
    if task is not None:
        task.cancel()
    shutil.rmtree(Path(row.dest_path), ignore_errors=True)
    row.status = DownloadStatus.PENDING
    row.fail_reason = None
    row.fail_detail = None
    row.bytes_done = 0
    row.retry_count = 0
    row.revision = requested_revision(db, row.recipe_id)
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    _dispatch(session_factory, settings)
    return row


def delete_download(db: Session, settings: Settings, download_id: str) -> None:
    row = db.get(Download, download_id)
    if row is None:
        raise DownloadNotFoundError(download_id)
    if row.status in (DownloadStatus.PENDING, DownloadStatus.DOWNLOADING):
        raise InvalidStateError(row.status)
    users = _deployments_using(db, row)
    if users:
        raise _in_use(users)
    if row.source != "local":
        dest = Path(row.dest_path).resolve()
        root = settings.models_dir.resolve()
        if root not in dest.parents:
            raise InvalidStateError(row.dest_path)
        shutil.rmtree(dest, ignore_errors=True)
    db.delete(row)
    db.commit()


def submit_token(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    download_id: str,
    hf_token: str,
) -> Download:
    row = db.get(Download, download_id)
    if row is None:
        raise DownloadNotFoundError(download_id)
    if row.status != DownloadStatus.AWAITING_TOKEN:
        raise InvalidStateError(row.status)
    row.hf_token_encrypted = crypto.encrypt_token(db, hf_token)
    row.status = DownloadStatus.PENDING
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    _dispatch(session_factory, settings)
    return row


REQUIRED_LOCAL_FILES = ["config.json"]
SHARD_INDEX_SUFFIX = ".safetensors.index.json"


class LocalPathIntegrityError(Exception):
    def __init__(self, missing: list[str]) -> None:
        super().__init__(f"missing files: {missing}")
        self.missing = missing


class WeightCheck(BaseModel):
    state: Literal["ok", "empty", "incomplete"]
    missing: list[str] = []


def _missing_shards(local_dir: Path, indexes: list[Path]) -> list[str]:
    fewest: list[str] | None = None
    for index in indexes:
        try:
            shards = set(json.loads(index.read_text(encoding="utf-8"))["weight_map"].values())
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            missing = [index.name]
        else:
            missing = sorted(s for s in shards if not (local_dir / s).is_file())
        if fewest is None or len(missing) < len(fewest):
            fewest = missing
    return fewest or []


def check_weights(local_dir: Path) -> WeightCheck:
    missing = [name for name in REQUIRED_LOCAL_FILES if not (local_dir / name).is_file()]
    indexes = sorted(local_dir.glob(f"*{SHARD_INDEX_SUFFIX}"))
    if not any(local_dir.glob("*.safetensors")) and not indexes:
        return WeightCheck(state="empty", missing=[*missing, "*.safetensors"])
    missing += _missing_shards(local_dir, indexes)
    return WeightCheck(state="incomplete" if missing else "ok", missing=missing)


def register_local(
    db: Session, settings: Settings, recipe: Recipe, variant_name: str, path: str
) -> Download:
    local_dir = Path(path)
    check = check_weights(local_dir)
    if check.state != "ok":
        raise LocalPathIntegrityError(check.missing)

    now = int(time.time())
    row = Download(
        id=uuid.uuid4().hex,
        recipe_id=recipe.id,
        variant_name=variant_name,
        source="local",
        repo_id=str(local_dir),
        dest_path=str(local_dir),
        status=DownloadStatus.COMPLETED,
        fail_reason=None,
        retry_count=0,
        bytes_done=0,
        bytes_total=0,
        hf_token_encrypted=None,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row
