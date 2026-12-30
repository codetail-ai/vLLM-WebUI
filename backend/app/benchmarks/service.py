import asyncio
import json
import time
import uuid
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import UTC, datetime

from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, sessionmaker

from app.benchmarks import guidellm
from app.benchmarks.runner import LevelJob, Runner, RunnerError, TargetInfo
from app.benchmarks.statuses import ACTIVE_BENCHMARK_STATUSES, AbortReason, BenchmarkStatus
from app.config import Settings
from app.db.models import BenchmarkCell, BenchmarkRun, Deployment
from app.deployments import docker_ops
from app.deployments.overrides import flag_value
from app.deployments.statuses import DeploymentStatus
from app.hardware.service import detect_hardware
from app.models import crypto

SCENARIOS: dict[str, tuple[int, int]] = {
    "chat": (512, 256),
    "rag": (4096, 512),
    "longform": (256, 1024),
}
DEFAULT_CONCURRENCY_LEVELS = [1, 2, 4, 8, 16]
DEFAULT_SECONDS_PER_LEVEL = 60
MIN_SECONDS_PER_LEVEL = 10
MAX_SECONDS_PER_LEVEL = 600
MAX_CONCURRENCY = 256
TEMPLATE_RESERVE_TOKENS = 128
WATCH_INTERVAL_SECONDS = 5.0
MAX_MODEL_LEN_FLAG = "--max-model-len"
MASK = "***"


class DeploymentNotFoundError(Exception):
    pass


class DockerUnavailableError(Exception):
    pass


class DeploymentNotRunningError(Exception):
    pass


class ContextExceededError(Exception):
    def __init__(self, max_model_len: int) -> None:
        super().__init__(max_model_len)
        self.max_model_len = max_model_len


class BusyError(Exception):
    ...


class RunNotFoundError(Exception):
    pass


class InvalidStateError(Exception):
    ...


class CellOut(BaseModel):
    concurrency: int
    prompt_tokens: int
    output_tokens: int
    completed: int
    errored: int
    error_rate: float
    ttft_p50_ms: float | None
    ttft_p95_ms: float | None
    ttft_p99_ms: float | None
    itl_p50_ms: float | None
    itl_p95_ms: float | None
    itl_p99_ms: float | None
    latency_p50_ms: float | None
    latency_p95_ms: float | None
    latency_p99_ms: float | None
    output_tps: float
    rps: float


class ProgressOut(BaseModel):
    current_concurrency: int | None
    level_started_at: str | None
    done: list[CellOut]


class BenchmarkRunOut(BaseModel):
    id: str
    deployment_id: str
    served_model_name: str
    scenario: str
    prompt_tokens: int
    output_tokens: int
    concurrency_levels: list[int]
    seconds_per_level: int
    status: BenchmarkStatus
    abort_reason: AbortReason | None
    abort_detail: str | None
    environment: dict
    created_at: str
    finished_at: str | None

    @classmethod
    def from_row(cls, row: BenchmarkRun) -> "BenchmarkRunOut":
        environment = json.loads(row.environment)
        return cls(
            id=row.id, deployment_id=row.deployment_id,
            served_model_name=environment.get("served_model_name", ""),
            scenario=row.scenario, prompt_tokens=row.prompt_tokens,
            output_tokens=row.output_tokens,
            concurrency_levels=json.loads(row.concurrency_levels),
            seconds_per_level=row.seconds_per_level, status=row.status,
            abort_reason=row.abort_reason, abort_detail=row.abort_detail,
            environment=environment, created_at=_iso(row.created_at),
            finished_at=_iso(row.finished_at) if row.finished_at is not None else None,
        )


class BenchmarkRunDetailOut(BenchmarkRunOut):
    cells: list[CellOut]
    progress: ProgressOut | None


def _iso(epoch: int) -> str:
    return datetime.fromtimestamp(epoch, tz=UTC).isoformat()


@dataclass
class _Active:
    run_id: str
    task: asyncio.Task | None = None
    current_concurrency: int | None = None
    level_started_at: int | None = None
    done: list[dict] = field(default_factory=list)
    subscribers: list[asyncio.Queue] = field(default_factory=list)
    shutting_down: bool = False


_active: _Active | None = None


def _cell_out(cell: BenchmarkCell | dict) -> CellOut:
    if isinstance(cell, dict):
        return CellOut(**cell)
    return CellOut.model_validate(cell, from_attributes=True)


def detail(db: Session, run_id: str) -> BenchmarkRunDetailOut:
    row = db.get(BenchmarkRun, run_id)
    if row is None:
        raise RunNotFoundError(run_id)
    cells = db.scalars(
        select(BenchmarkCell).where(BenchmarkCell.run_id == run_id)
        .order_by(BenchmarkCell.concurrency)
    ).all()
    progress = None
    active = _active
    if active is not None and active.run_id == run_id:
        progress = ProgressOut(
            current_concurrency=active.current_concurrency,
            level_started_at=(
                _iso(active.level_started_at) if active.level_started_at is not None else None
            ),
            done=[_cell_out(c) for c in active.done],
        )
    return BenchmarkRunDetailOut(
        **BenchmarkRunOut.from_row(row).model_dump(),
        cells=[_cell_out(c) for c in cells], progress=progress,
    )


def list_runs(db: Session) -> list[BenchmarkRunOut]:
    rows = db.scalars(select(BenchmarkRun).order_by(BenchmarkRun.created_at.desc())).all()
    return [BenchmarkRunOut.from_row(r) for r in rows]


def configured_max_model_len(args: list[str]) -> int | None:
    value = flag_value(args, MAX_MODEL_LEN_FLAG)
    if value is not None:
        with suppress(ValueError):
            return int(value)
    return None


def _fingerprint(row: Deployment | None, info: TargetInfo | None) -> tuple | None:
    if row is None or info is None or row.status != DeploymentStatus.RUNNING:
        return None
    return (row.container_id, row.started_at, row.engine_overrides, row.api_key_encrypted,
            info.started_at)


async def start(
    db: Session, session_factory: sessionmaker, settings: Settings, runner: Runner, *,
    deployment_id: str, scenario: str, concurrency_levels: list[int], seconds_per_level: int,
    context_length: int | None,
) -> BenchmarkRun:
    global _active
    if _active is not None:
        raise BusyError()
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if row.status != DeploymentStatus.RUNNING or not row.container_id:
        raise DeploymentNotRunningError(deployment_id)
    try:
        info = await runner.inspect(row.container_id)
    except Exception as exc:  # noqa: BLE001
        raise DockerUnavailableError(str(exc)) from exc
    if info is None:
        raise DeploymentNotRunningError(deployment_id)
    prompt_tokens, output_tokens = SCENARIOS[scenario]
    max_model_len = configured_max_model_len(info.args) or context_length
    if (
        max_model_len is not None
        and prompt_tokens + output_tokens + TEMPLATE_RESERVE_TOKENS > max_model_len
    ):
        raise ContextExceededError(max_model_len)

    api_key = crypto.decrypt_token(db, row.api_key_encrypted)
    hardware = await asyncio.to_thread(detect_hardware, settings)
    gpu_indices = json.loads(row.gpu_indices)
    environment = {
        "served_model_name": row.served_model_name,
        "recipe_id": row.recipe_id,
        "variant_name": row.variant_name,
        "image_tag": row.image_tag,
        "gpus": [
            {"index": g.index, "name": g.name, "vram_total_mb": g.vram_total_mb}
            for g in hardware.gpus if g.index in gpu_indices
        ],
        "command": [arg.replace(api_key, MASK) for arg in info.args],
        "max_model_len": max_model_len,
        "guidellm_version": guidellm.VERSION,
        "guidellm_image": guidellm.IMAGE,
    }
    if _active is not None:
        raise BusyError()
    now = int(time.time())
    run = BenchmarkRun(
        id=uuid.uuid4().hex, deployment_id=deployment_id, scenario=scenario,
        prompt_tokens=prompt_tokens, output_tokens=output_tokens,
        concurrency_levels=json.dumps(concurrency_levels), seconds_per_level=seconds_per_level,
        status=BenchmarkStatus.QUEUED, abort_reason=None, abort_detail=None,
        environment=json.dumps(environment), created_at=now, finished_at=None,
    )
    db.add(run)
    db.commit()
    active = _Active(run_id=run.id)
    _active = active
    active.task = asyncio.create_task(_execute(
        active, session_factory, runner, run, row.model_path, api_key,
        f"http://{info.ip}:{docker_ops.CONTAINER_PORT}", _fingerprint(row, info),
    ))
    return run


class _Abort(Exception):
    def __init__(self, reason: AbortReason, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason
        self.detail = detail


async def _current_fingerprint(
    session_factory: sessionmaker, runner: Runner, deployment_id: str
) -> tuple | None:
    with session_factory() as db:
        row = db.get(Deployment, deployment_id)
    info = await runner.inspect(row.container_id) if row and row.container_id else None
    return _fingerprint(row, info)


async def _execute(
    active: _Active, session_factory: sessionmaker, runner: Runner, run: BenchmarkRun,
    model_path: str, api_key: str, target: str, baseline: tuple | None,
) -> None:
    global _active

    async def check_target() -> None:
        try:
            now = await _current_fingerprint(session_factory, runner, run.deployment_id)
        except Exception as exc:  # noqa: BLE001
            raise _Abort(AbortReason.TARGET_CHANGED, f"read deployment: {exc}") from exc
        if now != baseline:
            raise _Abort(AbortReason.TARGET_CHANGED, "deployment restarted, stopped or changed")

    levels = json.loads(run.concurrency_levels)
    status, reason, detail_text = BenchmarkStatus.COMPLETED, None, None
    try:
        _update(session_factory, run.id, status=BenchmarkStatus.RUNNING)
        await _publish(session_factory, active)
        for index, concurrency in enumerate(levels):
            await check_target()
            active.current_concurrency = concurrency
            active.level_started_at = int(time.time())
            await _publish(session_factory, active)
            job = LevelJob(
                run_id=run.id, concurrency=concurrency, prompt_tokens=run.prompt_tokens,
                output_tokens=run.output_tokens, seconds=run.seconds_per_level,
                seed=run.created_at + index, target=target,
                model=json.loads(run.environment)["served_model_name"], api_key=api_key,
                model_path=model_path,
            )
            level = asyncio.create_task(runner.run_level(job))
            try:
                while not level.done():
                    await asyncio.wait({level}, timeout=WATCH_INTERVAL_SECONDS)
                    if not level.done():
                        await check_target()
            finally:
                if not level.done():
                    level.cancel()
                    with suppress(asyncio.CancelledError, Exception):
                        await level
            try:
                raw = level.result()
                stats = guidellm.parse(raw)
            except (RunnerError, ValueError) as exc:
                raise _Abort(
                    AbortReason.LOAD_GENERATOR_FAILED, f"concurrency={concurrency}: {exc}"
                ) from exc
            active.done.append({
                "concurrency": concurrency, "prompt_tokens": run.prompt_tokens,
                "output_tokens": run.output_tokens, **stats,
            })
        await check_target()
    except _Abort as abort:
        status, reason, detail_text = BenchmarkStatus.FAILED, abort.reason, abort.detail
    except asyncio.CancelledError:
        if active.shutting_down:
            status, reason = BenchmarkStatus.FAILED, AbortReason.INTERRUPTED
        else:
            status, reason = BenchmarkStatus.CANCELED, AbortReason.USER_ABORTED
    except Exception as exc:  # noqa: BLE001
        status, reason = BenchmarkStatus.FAILED, AbortReason.LOAD_GENERATOR_FAILED
        detail_text = f"{type(exc).__name__}: {exc}"
    if detail_text is not None:
        detail_text = detail_text.replace(api_key, MASK)[:2000]
    cells = active.done if status == BenchmarkStatus.COMPLETED else []
    try:
        try:
            _finish(session_factory, run.id, cells, status, reason, detail_text)
        except Exception as exc:  # noqa: BLE001
            _finish(
                session_factory, run.id, [], BenchmarkStatus.FAILED,
                AbortReason.LOAD_GENERATOR_FAILED, f"save results: {exc}"[:2000],
            )
    finally:
        _active = None
        await _publish(session_factory, active)


def _finish(
    session_factory: sessionmaker, run_id: str, cells: list[dict], status: BenchmarkStatus,
    reason: AbortReason | None, detail_text: str | None,
) -> None:
    with session_factory() as db:
        db.add_all(BenchmarkCell(run_id=run_id, **cell) for cell in cells)
        row = db.get(BenchmarkRun, run_id)
        row.status, row.abort_reason, row.abort_detail = status, reason, detail_text
        row.finished_at = int(time.time())
        db.commit()


def _update(session_factory: sessionmaker, run_id: str, **fields) -> None:
    with session_factory() as db:
        row = db.get(BenchmarkRun, run_id)
        for key, value in fields.items():
            setattr(row, key, value)
        db.commit()


async def _publish(session_factory: sessionmaker, active: _Active) -> None:
    if not active.subscribers:
        return
    with session_factory() as db:
        payload = detail(db, active.run_id).model_dump_json()
    for queue in list(active.subscribers):
        await queue.put(payload)


async def subscribe(session_factory: sessionmaker, run_id: str):
    active = _active if _active is not None and _active.run_id == run_id else None
    queue: asyncio.Queue = asyncio.Queue()
    if active is not None:
        active.subscribers.append(queue)
    try:
        with session_factory() as db:
            initial = detail(db, run_id)
    except RunNotFoundError:
        if active is not None:
            active.subscribers.remove(queue)
        raise

    async def events():
        try:
            yield f"data: {initial.model_dump_json()}\n\n"
            if active is None or initial.status not in ACTIVE_BENCHMARK_STATUSES:
                return
            while True:
                payload = await queue.get()
                yield f"data: {payload}\n\n"
                if json.loads(payload)["status"] not in ACTIVE_BENCHMARK_STATUSES:
                    return
        finally:
            if active is not None:
                with suppress(ValueError):
                    active.subscribers.remove(queue)

    return events()


async def cancel(session_factory: sessionmaker, run_id: str) -> None:
    active = _active
    if active is None or active.run_id != run_id:
        with session_factory() as db:
            row = db.get(BenchmarkRun, run_id)
            if row is None:
                raise RunNotFoundError(run_id)
            if row.status not in ACTIVE_BENCHMARK_STATUSES:
                raise InvalidStateError(run_id)
        _finish(
            session_factory, run_id, [], BenchmarkStatus.FAILED, AbortReason.INTERRUPTED, None
        )
        return
    active.task.cancel()
    with suppress(asyncio.CancelledError):
        await active.task


def delete_run(db: Session, run_id: str) -> None:
    row = db.get(BenchmarkRun, run_id)
    if row is None:
        raise RunNotFoundError(run_id)
    if row.status in ACTIVE_BENCHMARK_STATUSES:
        raise InvalidStateError(run_id)
    db.execute(delete(BenchmarkCell).where(BenchmarkCell.run_id == run_id))
    db.delete(row)
    db.commit()


async def recover(session_factory: sessionmaker, runner: Runner | None) -> None:
    with session_factory() as db:
        for row in db.scalars(
            select(BenchmarkRun).where(BenchmarkRun.status.in_(ACTIVE_BENCHMARK_STATUSES))
        ):
            row.status, row.abort_reason = BenchmarkStatus.FAILED, AbortReason.INTERRUPTED
            row.finished_at = int(time.time())
        db.commit()
    if runner is not None:
        with suppress(Exception):  # noqa: BLE001
            await runner.remove_leftovers()


async def shutdown() -> None:
    active = _active
    if active is None or active.task is None:
        return
    active.shutting_down = True
    active.task.cancel()
    with suppress(asyncio.CancelledError):
        await active.task
