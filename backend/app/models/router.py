from pathlib import Path
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import i18n_keys
from app.config import Settings, get_settings
from app.db.models import Download
from app.db.session import get_db
from app.models import service
from app.models.backends.base import GatedRepoError
from app.models.statuses import DownloadStatus
from app.recipes import custom
from app.recipes.models import Recipe

router = APIRouter(prefix="/api/models")


def _get_recipe(request: Request, recipe_id: str) -> Recipe:
    recipe = custom.find_recipe(request.app.state, recipe_id)
    if recipe is None:
        raise HTTPException(status_code=404, detail=i18n_keys.RECIPES_NOT_FOUND)
    return recipe


def _check_variant(recipe: Recipe, variant_name: str) -> None:
    if not any(v.name == variant_name for v in recipe.variants):
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_VARIANT_NOT_FOUND)


class DownloadOut(BaseModel):
    id: str
    recipe_id: str
    variant_name: str
    source: str
    repo_id: str
    status: DownloadStatus
    fail_reason: str | None
    fail_detail: str | None
    bytes_done: int
    bytes_total: int
    disk_state: Literal["ok", "empty", "incomplete"] | None
    queue_position: int | None
    revision: str | None

    @classmethod
    def from_row(cls, row: Download, db: Session) -> "DownloadOut":
        disk_state = (
            service.check_weights(Path(row.dest_path)).state
            if row.status == DownloadStatus.COMPLETED else None
        )
        return cls(
            id=row.id,
            recipe_id=row.recipe_id,
            variant_name=row.variant_name,
            source=row.source,
            repo_id=row.repo_id,
            status=row.status,
            fail_reason=row.fail_reason,
            fail_detail=row.fail_detail,
            bytes_done=row.bytes_done,
            bytes_total=row.bytes_total,
            disk_state=disk_state,
            queue_position=service.queue_position(db, row),
            revision=row.revision,
        )


class PrecheckBody(BaseModel):
    recipe_id: str
    variant_name: str
    source: Literal["hf", "modelscope"]
    hf_token: str | None = None


@router.post("/precheck")
def precheck(
    body: PrecheckBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> service.PrecheckResult:
    recipe = _get_recipe(request, body.recipe_id)
    _check_variant(recipe, body.variant_name)
    token = body.hf_token or service.global_token(db, settings, body.source)
    try:
        return service.precheck(
            settings, recipe, body.variant_name, body.source, token,
            service.requested_revision(db, recipe.id),
        )
    except service.ModelScopeUnavailableError as exc:
        raise HTTPException(status_code=400, detail=i18n_keys.MODELS_SOURCE_UNAVAILABLE) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_REPO_NOT_FOUND) from exc
    except GatedRepoError as exc:
        raise HTTPException(status_code=401, detail=i18n_keys.MODELS_GATED) from exc
    except (httpx.HTTPError, ConnectionError) as exc:
        raise HTTPException(status_code=502, detail=i18n_keys.MODELS_HUB_UNREACHABLE) from exc


class StartDownloadBody(BaseModel):
    recipe_id: str
    variant_name: str
    source: Literal["hf", "modelscope"]
    hf_token: str | None = None


@router.post("/downloads")
async def start_download(
    body: StartDownloadBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DownloadOut:
    recipe = _get_recipe(request, body.recipe_id)
    _check_variant(recipe, body.variant_name)
    try:
        row = service.start_download(
            db,
            request.app.state.session_factory,
            settings,
            recipe,
            body.variant_name,
            body.source,
            body.hf_token,
        )
    except service.ModelScopeUnavailableError as exc:
        raise HTTPException(status_code=400, detail=i18n_keys.MODELS_SOURCE_UNAVAILABLE) from exc
    return DownloadOut.from_row(row, db)


@router.get("/downloads")
def find_download(
    recipe_id: str, variant_name: str, db: Session = Depends(get_db)
) -> DownloadOut | None:
    row = db.scalar(
        select(Download)
        .where(Download.recipe_id == recipe_id, Download.variant_name == variant_name)
        .order_by(Download.created_at.desc())
    )
    return DownloadOut.from_row(row, db) if row is not None else None


@router.get("/downloads/{download_id}")
def get_download(download_id: str, db: Session = Depends(get_db)) -> DownloadOut:
    row = db.get(Download, download_id)
    if row is None:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND)
    return DownloadOut.from_row(row, db)


@router.get("/downloads/{download_id}/stream")
async def stream_download(download_id: str, request: Request) -> StreamingResponse:
    queue = service.open_subscription(download_id)
    with request.app.state.session_factory() as db:
        row = db.get(Download, download_id)
        if row is None:
            service.close_subscription(download_id, queue)
            raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND)
        initial = DownloadOut.from_row(row, db).model_dump()
    return StreamingResponse(
        service.subscribe(download_id, initial, queue), media_type="text/event-stream"
    )


@router.post("/downloads/{download_id}/cancel")
async def cancel_download(download_id: str, db: Session = Depends(get_db)) -> DownloadOut:
    try:
        row = service.cancel(db, download_id)
    except service.DownloadNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.MODELS_INVALID_STATE) from exc
    return DownloadOut.from_row(row, db)


def _in_use_response(exc: service.DownloadInUseError) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={"detail": i18n_keys.MODELS_IN_USE, "deployments": exc.deployments},
    )


@router.delete("/downloads/{download_id}", status_code=204, response_model=None)
def delete_download(
    download_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    try:
        service.delete_download(db, settings, download_id)
    except service.DownloadNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.MODELS_INVALID_STATE) from exc
    except service.DownloadInUseError as exc:
        return _in_use_response(exc)
    return Response(status_code=204)


@router.post("/downloads/{download_id}/retry")
async def retry_download(
    download_id: str,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DownloadOut:
    try:
        row = service.retry(db, request.app.state.session_factory, settings, download_id)
    except service.DownloadNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.MODELS_INVALID_STATE) from exc
    return DownloadOut.from_row(row, db)


@router.post("/downloads/{download_id}/redownload", response_model=DownloadOut)
async def redownload_download(
    download_id: str,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DownloadOut | JSONResponse:
    try:
        row = service.redownload(db, request.app.state.session_factory, settings, download_id)
    except service.DownloadNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.MODELS_INVALID_STATE) from exc
    except service.DownloadInUseError as exc:
        return _in_use_response(exc)
    return DownloadOut.from_row(row, db)


class TokenBody(BaseModel):
    hf_token: str


@router.patch("/downloads/{download_id}/token")
async def submit_token(
    download_id: str,
    body: TokenBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DownloadOut:
    try:
        row = service.submit_token(
            db, request.app.state.session_factory, settings, download_id, body.hf_token
        )
    except service.DownloadNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.MODELS_NOT_FOUND) from exc
    except service.InvalidStateError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.MODELS_INVALID_STATE) from exc
    return DownloadOut.from_row(row, db)


class LocalPathBody(BaseModel):
    recipe_id: str
    variant_name: str
    path: str


@router.post("/local")
def register_local(
    body: LocalPathBody,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DownloadOut:
    recipe = _get_recipe(request, body.recipe_id)
    try:
        row = service.register_local(db, settings, recipe, body.variant_name, body.path)
    except service.LocalPathIntegrityError as exc:
        raise HTTPException(status_code=400, detail=i18n_keys.MODELS_LOCAL_MISSING_FILES) from exc
    return DownloadOut.from_row(row, db)
