import json
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import i18n_keys
from app.config import Settings
from app.db.models import Deployment
from app.db.session import get_db
from app.deployments import docker_ops, service, streams
from app.deployments.overrides import (
    Overrides,
    OverrideValidationError,
    build_overrides,
    parse_overrides,
)
from app.deployments.statuses import DeploymentStatus
from app.models import crypto
from app.parameters.service import get_effective_settings
from app.recipes import custom
from app.recipes.models import Recipe

router = APIRouter(prefix="/api/deployments")
engine_images_router = APIRouter(prefix="/api/engine-images")


@engine_images_router.get("")
def list_engine_images(
    min_version: str | None = Query(None, pattern=r"^\d+(\.\d+){1,3}$"),
    settings: Settings = Depends(get_effective_settings),
) -> service.EngineImages:
    return service.engine_images(settings, min_version)


def _overrides_or_400(**kwargs) -> Overrides:
    try:
        return build_overrides(**kwargs)
    except OverrideValidationError as exc:
        raise HTTPException(status_code=400, detail=i18n_keys.DEPLOYMENTS_OVERRIDE_INVALID) from exc


def _get_recipe(request: Request, recipe_id: str) -> Recipe:
    recipe = custom.find_recipe(request.app.state, recipe_id)
    if recipe is None:
        raise HTTPException(status_code=404, detail=i18n_keys.RECIPES_NOT_FOUND)
    return recipe


def _check_variant(recipe: Recipe, variant_name: str) -> None:
    if not any(v.name == variant_name for v in recipe.variants):
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_VARIANT_NOT_FOUND)


def _iso(epoch: int | None) -> str | None:
    return datetime.fromtimestamp(epoch, tz=UTC).isoformat() if epoch is not None else None


class DeploymentOut(BaseModel):
    id: str
    recipe_id: str
    variant_name: str
    port: int
    served_model_name: str
    engine_overrides: dict | None
    gpu_indices: list[int]
    image_tag: str
    status: DeploymentStatus
    error_key: str | None
    error_params: dict | None
    started_at: str | None
    failure_log: str | None
    failed_at: str | None
    smoke_result: dict | None
    last_good_overrides: dict | None

    @classmethod
    def from_row(cls, row: Deployment) -> "DeploymentOut":
        return cls(
            id=row.id,
            recipe_id=row.recipe_id,
            variant_name=row.variant_name,
            port=row.port,
            served_model_name=row.served_model_name,
            engine_overrides=json.loads(row.engine_overrides) if row.engine_overrides else None,
            gpu_indices=json.loads(row.gpu_indices),
            image_tag=row.image_tag,
            status=row.status,
            error_key=row.error_key,
            error_params=json.loads(row.error_params) if row.error_params else None,
            started_at=_iso(row.started_at),
            failure_log=row.failure_log,
            failed_at=_iso(row.failed_at),
            smoke_result=json.loads(row.smoke_result) if row.smoke_result else None,
            last_good_overrides=(
                json.loads(row.last_good_overrides) if row.last_good_overrides else None
            ),
        )


class DeploymentDetailOut(DeploymentOut):
    api_key: str
    command: list[str]
    model_path: str

    @classmethod
    def from_row_with_key(
        cls, row: Deployment, api_key: str, command: list[str]
    ) -> "DeploymentDetailOut":
        return cls(
            **DeploymentOut.from_row(row).model_dump(),
            api_key=api_key, command=command, model_path=row.model_path,
        )


def _detail(
    request: Request, db: Session, settings: Settings, row: Deployment
) -> DeploymentDetailOut:
    api_key = crypto.decrypt_token(db, row.api_key_encrypted)
    recipe = custom.find_recipe(request.app.state, row.recipe_id)
    variant = (
        next((v for v in recipe.variants if v.name == row.variant_name), None) if recipe else None
    )
    command: list[str] = []
    if recipe is not None and variant is not None:
        _, container_model_path = docker_ops.model_mount(settings, row.model_path)
        command = service.build_command(
            recipe, variant, container_model_path, row.served_model_name,
            parse_overrides(row.engine_overrides),
            fitted_gpu_memory_utilization=(
                row.fitted_gpu_memory_utilization if row.container_id else None
            ),
        )
    return DeploymentDetailOut.from_row_with_key(row, api_key, command)


HostPort = Annotated[int, Field(ge=1, le=65535)]


class PrecheckBody(BaseModel):
    recipe_id: str
    variant_name: str
    port: HostPort | None = None
    deployment_id: str | None = None
    params: dict[str, float | int] = Field(default_factory=dict)
    image_tag: str | None = None


@router.post("/precheck")
def precheck(
    body: PrecheckBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> service.DeployPrecheck:
    recipe = _get_recipe(request, body.recipe_id)
    _check_variant(recipe, body.variant_name)
    overrides = _overrides_or_400(params=body.params, extra_args_raw="", image_tag=body.image_tag)
    return service.precheck(
        db, settings, recipe, body.variant_name,
        port_override=body.port, exclude_deployment_id=body.deployment_id, overrides=overrides,
    )


class CreateBody(BaseModel):
    recipe_id: str
    variant_name: str
    port: HostPort | None = None
    served_model_name: str | None = None
    params: dict[str, float | int] = Field(default_factory=dict)
    extra_args: str = ""
    startup_timeout_minutes: int | None = None
    image_tag: str | None = None
    env: dict[str, str] = Field(default_factory=dict)


@router.post("")
async def create_deployment(
    body: CreateBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentOut:
    recipe = _get_recipe(request, body.recipe_id)
    _check_variant(recipe, body.variant_name)
    overrides = _overrides_or_400(
        params=body.params, extra_args_raw=body.extra_args,
        startup_timeout_minutes=body.startup_timeout_minutes,
        image_tag=body.image_tag, env=body.env,
    )
    row = await service.create_deployment(
        db, request.app.state.session_factory, settings, recipe, body.variant_name,
        port=body.port, served_model_name=body.served_model_name,
        overrides=overrides,
    )
    return DeploymentOut.from_row(row)


@router.get("")
def list_deployments(
    recipe_id: str | None = None,
    variant_name: str | None = None,
    db: Session = Depends(get_db),
) -> list[DeploymentOut]:
    query = select(Deployment).order_by(Deployment.created_at.desc())
    if recipe_id is not None:
        query = query.where(Deployment.recipe_id == recipe_id)
    if variant_name is not None:
        query = query.where(Deployment.variant_name == variant_name)
    return [DeploymentOut.from_row(row) for row in db.scalars(query).all()]


@router.get("/events")
async def stream_events(request: Request) -> StreamingResponse:
    queue = streams.register_all()
    try:
        with request.app.state.session_factory() as db:
            rows = db.scalars(select(Deployment)).all()
            initials = [
                {
                    "deployment_id": row.id,
                    "status": row.status,
                    "error_key": row.error_key,
                    "error_params": json.loads(row.error_params) if row.error_params else None,
                    "log": None,
                }
                for row in rows
            ]
    except Exception:
        streams.unregister_all(queue)
        raise
    return StreamingResponse(
        streams.subscribe_all(queue, initials), media_type="text/event-stream"
    )


@router.get("/{deployment_id}")
def get_deployment(
    deployment_id: str,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentDetailOut:
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    return _detail(request, db, settings, row)


@router.get("/{deployment_id}/logs")
async def stream_logs(deployment_id: str, request: Request) -> StreamingResponse:
    queue = streams.register(deployment_id)
    try:
        with request.app.state.session_factory() as db:
            row = db.get(Deployment, deployment_id)
        if row is None:
            streams.unregister(deployment_id, queue)
            raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
        initial = {
            "status": row.status,
            "error_key": row.error_key,
            "error_params": json.loads(row.error_params) if row.error_params else None,
            "log": None,
        }
    except HTTPException:
        raise
    except Exception:
        streams.unregister(deployment_id, queue)
        raise
    return StreamingResponse(
        streams.subscribe(deployment_id, queue, initial), media_type="text/event-stream"
    )


@router.get("/{deployment_id}/container-logs")
async def stream_container_logs(deployment_id: str, request: Request) -> StreamingResponse:
    with request.app.state.session_factory() as db:
        row = db.get(Deployment, deployment_id)
        if row is None or not row.container_id:
            raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
        api_key = crypto.decrypt_token(db, row.api_key_encrypted)
        container_id = row.container_id
    return StreamingResponse(
        streams.stream_container_logs(container_id, api_key),
        media_type="text/event-stream",
    )


@router.post("/{deployment_id}/cancel")
async def cancel_deployment(
    deployment_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentOut:
    try:
        row = await service.cancel(db, settings, deployment_id)
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE) from exc
    except service.StopFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_STOP_FAILED) from exc
    return DeploymentOut.from_row(row)


@router.post("/{deployment_id}/stop")
async def stop_deployment(
    deployment_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentOut:
    try:
        row = await service.stop(db, settings, deployment_id)
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE) from exc
    except service.StopFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_STOP_FAILED) from exc
    return DeploymentOut.from_row(row)


@router.post("/{deployment_id}/start")
async def start_deployment(
    deployment_id: str,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentOut:
    existing = db.get(Deployment, deployment_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    recipe = _get_recipe(request, existing.recipe_id)
    _check_variant(recipe, existing.variant_name)
    try:
        row = await service.start(
            db, request.app.state.session_factory, settings, recipe, deployment_id
        )
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE) from exc
    except service.StartFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_START_FAILED) from exc
    return DeploymentOut.from_row(row)


@router.post("/{deployment_id}/regenerate-key")
async def regenerate_key(
    deployment_id: str,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentDetailOut:
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    recipe = _get_recipe(request, row.recipe_id)
    _check_variant(recipe, row.variant_name)
    try:
        row = await service.regenerate_api_key(
            db, request.app.state.session_factory, settings, recipe, deployment_id
        )
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE) from exc
    except service.RegenerateFailedError as exc:
        raise HTTPException(
            status_code=502, detail=i18n_keys.DEPLOYMENTS_REGENERATE_FAILED
        ) from exc
    return _detail(request, db, settings, row)


class RetryBody(BaseModel):
    port: HostPort | None = None
    served_model_name: str | None = None
    params: dict[str, float | int] | None = None
    extra_args: str | None = None
    startup_timeout_minutes: int | None = None
    image_tag: str | None = None
    env: dict[str, str] | None = None
    restore_last_good: bool = False


@router.post("/{deployment_id}/retry")
async def retry_deployment(
    deployment_id: str,
    body: RetryBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentOut:
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    recipe = _get_recipe(request, row.recipe_id)
    _check_variant(recipe, row.variant_name)
    overrides = None
    if body.restore_last_good:
        if row.last_good_overrides is None:
            raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE)
        overrides = parse_overrides(row.last_good_overrides)
    elif (
        body.params is not None or body.extra_args is not None
        or body.startup_timeout_minutes is not None
        or body.image_tag is not None or body.env is not None
    ):
        overrides = _overrides_or_400(
            params=body.params or {}, extra_args_raw=body.extra_args or "",
            startup_timeout_minutes=body.startup_timeout_minutes,
            image_tag=body.image_tag, env=body.env,
        )
    try:
        row = await service.retry(
            db, request.app.state.session_factory, settings, recipe, deployment_id,
            port=body.port, served_model_name=body.served_model_name,
            overrides=overrides,
        )
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE) from exc
    except service.StartFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_START_FAILED) from exc
    return DeploymentOut.from_row(row)


class ConfigBody(BaseModel):
    port: HostPort | None = None
    served_model_name: str | None = None
    params: dict[str, float | int] = Field(default_factory=dict)
    extra_args: str = ""
    startup_timeout_minutes: int | None = None
    image_tag: str | None = None
    env: dict[str, str] = Field(default_factory=dict)


@router.put("/{deployment_id}/config")
async def update_config(
    deployment_id: str,
    body: ConfigBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> DeploymentOut:
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    recipe = _get_recipe(request, row.recipe_id)
    _check_variant(recipe, row.variant_name)
    overrides = _overrides_or_400(
        params=body.params, extra_args_raw=body.extra_args,
        startup_timeout_minutes=body.startup_timeout_minutes,
        image_tag=body.image_tag, env=body.env,
    )
    try:
        row = await service.update_config(
            db, request.app.state.session_factory, settings, recipe, deployment_id,
            port=body.port, served_model_name=body.served_model_name, overrides=overrides,
        )
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.DEPLOYMENTS_INVALID_STATE) from exc
    except service.StartFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_START_FAILED) from exc
    except service.StopFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_STOP_FAILED) from exc
    return DeploymentOut.from_row(row)


@router.delete("/{deployment_id}", status_code=204)
async def delete_deployment(
    deployment_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_effective_settings),
) -> Response:
    try:
        await service.delete(db, settings, deployment_id)
    except service.DeploymentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND) from exc
    except service.DeleteFailedError as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.DEPLOYMENTS_DELETE_FAILED) from exc
    return Response(status_code=204)
