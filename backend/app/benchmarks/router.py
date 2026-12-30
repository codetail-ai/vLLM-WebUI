from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app import i18n_keys
from app.benchmarks import service
from app.benchmarks.runner import Runner
from app.config import Settings
from app.db.models import Deployment
from app.db.session import get_db
from app.parameters.service import get_effective_settings
from app.recipes import custom

router = APIRouter(prefix="/api/benchmarks")


def get_runner(request: Request) -> Runner:
    return request.app.state.benchmark_runner


class StartBody(BaseModel):
    deployment_id: str
    scenario: Literal["chat", "rag", "longform"] = "chat"
    concurrency_levels: list[int] = Field(
        default_factory=lambda: list(service.DEFAULT_CONCURRENCY_LEVELS), min_length=1
    )
    seconds_per_level: int = Field(
        default=service.DEFAULT_SECONDS_PER_LEVEL,
        ge=service.MIN_SECONDS_PER_LEVEL, le=service.MAX_SECONDS_PER_LEVEL,
    )

    @field_validator("concurrency_levels")
    @classmethod
    def _levels(cls, levels: list[int]) -> list[int]:
        if any(level < 1 or level > service.MAX_CONCURRENCY for level in levels):
            raise ValueError(f"concurrency must be between 1 and {service.MAX_CONCURRENCY}")
        if len(set(levels)) != len(levels):
            raise ValueError("duplicate concurrency level")
        return levels


def _context_length(request: Request, db: Session, deployment_id: str) -> int | None:
    row = db.get(Deployment, deployment_id)
    if row is None:
        return None
    recipe = custom.find_recipe(request.app.state, row.recipe_id)
    return recipe.context_length or None if recipe else None


@router.post("", status_code=201)
async def start_benchmark(
    body: StartBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
    runner: Runner = Depends(get_runner),
) -> service.BenchmarkRunDetailOut:
    try:
        run = await service.start(
            db, request.app.state.session_factory, settings, runner,
            deployment_id=body.deployment_id, scenario=body.scenario,
            concurrency_levels=body.concurrency_levels,
            seconds_per_level=body.seconds_per_level,
            context_length=_context_length(request, db, body.deployment_id),
        )
    except service.BusyError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.BENCHMARKS_BUSY) from exc
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.DeploymentNotRunningError as exc:
        raise HTTPException(
            status_code=409, detail=i18n_keys.BENCHMARKS_DEPLOYMENT_NOT_RUNNING
        ) from exc
    except service.DockerUnavailableError as exc:
        raise HTTPException(
            status_code=502, detail=i18n_keys.BENCHMARKS_DOCKER_UNAVAILABLE
        ) from exc
    except service.ContextExceededError as exc:
        raise HTTPException(
            status_code=400, detail=i18n_keys.BENCHMARKS_CONTEXT_EXCEEDED
        ) from exc
    return service.detail(db, run.id)


@router.get("")
def list_benchmarks(db: Session = Depends(get_db)) -> list[service.BenchmarkRunOut]:
    return service.list_runs(db)


@router.get("/{run_id}")
def get_benchmark(run_id: str, db: Session = Depends(get_db)) -> service.BenchmarkRunDetailOut:
    try:
        return service.detail(db, run_id)
    except service.RunNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.BENCHMARKS_NOT_FOUND) from exc


@router.get("/{run_id}/stream")
async def stream_benchmark(run_id: str, request: Request) -> StreamingResponse:
    try:
        events = await service.subscribe(request.app.state.session_factory, run_id)
    except service.RunNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.BENCHMARKS_NOT_FOUND) from exc
    return StreamingResponse(events, media_type="text/event-stream")


@router.post("/{run_id}/cancel")
async def cancel_benchmark(
    run_id: str, request: Request, db: Session = Depends(get_db)
) -> service.BenchmarkRunDetailOut:
    try:
        await service.cancel(request.app.state.session_factory, run_id)
    except service.RunNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.BENCHMARKS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.BENCHMARKS_INVALID_STATE) from exc
    return service.detail(db, run_id)


@router.delete("/{run_id}", status_code=204)
def delete_benchmark(run_id: str, db: Session = Depends(get_db)) -> Response:
    try:
        service.delete_run(db, run_id)
    except service.RunNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.BENCHMARKS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.BENCHMARKS_INVALID_STATE) from exc
    return Response(status_code=204)
