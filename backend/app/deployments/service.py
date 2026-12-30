import asyncio
import json
import logging
import re
import secrets
import time
import uuid
from pathlib import Path

import docker
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app import i18n_keys
from app.config import Settings
from app.db.models import Deployment, Download
from app.deployments import docker_ops, errors, gpu_assign, ports, streams
from app.deployments.overrides import (
    API_KEY_ENV,
    OVERRIDES,
    Overrides,
    dump_overrides,
    flag_value,
    normalize_flag,
    parse_overrides,
    without_flag,
)
from app.deployments.statuses import DeploymentStatus
from app.hardware import processes
from app.hardware.service import HardwareInfo, detect_hardware
from app.models import crypto
from app.models import service as models_service
from app.models.statuses import DownloadStatus
from app.recipes.models import Recipe, RecipeVariant

logger = logging.getLogger(__name__)

_admission = asyncio.Lock()

SETTLED_STATUSES = {DeploymentStatus.STOPPED, DeploymentStatus.FAILED}

CANCELLABLE_STATUSES = {
    DeploymentStatus.PENDING, DeploymentStatus.PULLING_IMAGE,
    DeploymentStatus.STARTING_CONTAINER, DeploymentStatus.CHECKING_HEALTH,
}


GPU_UTIL_FLAG = OVERRIDES["gpu_memory_utilization"].flag
SERVED_NAME_FLAG = "--served-model-name"
REASONING_FLAG = "--reasoning-parser"
TEMPLATE_KWARGS_FLAG = "--default-chat-template-kwargs"


def default_reasoning_args(recipe: Recipe, variant: RecipeVariant) -> list[str]:
    feature = recipe.features.get("reasoning")
    if feature and len(feature.args) == 2 and feature.args[0] == REASONING_FLAG:
        args = list(feature.args)
        if variant.thinking_default is False:
            args += [TEMPLATE_KWARGS_FLAG, '{"enable_thinking": false}']
        return args
    return []


def _version_tuple(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def _default_tag(settings: Settings, min_vllm_version: str | None) -> str:
    version = settings.vllm_default_version
    if min_vllm_version is not None:
        version = max(version, min_vllm_version, key=_version_tuple)
    return f"v{version}"


def resolve_image_tag(
    settings: Settings, variant: RecipeVariant, image_tag: str | None = None
) -> str:
    if settings.vllm_image_override:
        return settings.vllm_image_override
    tag = image_tag or _default_tag(settings, variant.min_vllm_version)
    return f"{settings.vllm_image_repo}:{tag}"


_VERSION_TAG = re.compile(r"v(\d+(?:\.\d+){1,3})")


class EngineImage(BaseModel):
    tag: str
    default: bool
    present: bool


class EngineImages(BaseModel):
    repo: str
    default_tag: str
    images: list[EngineImage]


def _docker_local_image_tags(repo: str) -> set[str] | None:
    try:
        return docker_ops.local_image_tags(docker_ops.make_client(), repo)
    except Exception:  # noqa: BLE001
        return None


def engine_images(settings: Settings, min_version: str | None) -> EngineImages:
    default_tag = _default_tag(settings, min_version)
    local = _docker_local_image_tags(settings.vllm_image_repo) or set()
    versions = {
        tag: _version_tuple(m.group(1))
        for tag in local | {default_tag}
        if (m := _VERSION_TAG.fullmatch(tag))
    }
    floor = _version_tuple(min_version) if min_version else ()
    tags = sorted(
        (tag for tag, version in versions.items() if version >= floor),
        key=versions.__getitem__, reverse=True,
    )
    return EngineImages(
        repo=settings.vllm_image_repo, default_tag=default_tag,
        images=[
            EngineImage(tag=tag, default=tag == default_tag, present=tag in local)
            for tag in tags
        ],
    )


def _set_flag(args: list[str], flag: str, value: str) -> list[str]:
    return [*without_flag(args, flag), flag, value]


def build_environment(
    recipe: Recipe, variant: RecipeVariant, api_key: str, env: dict[str, str] | None = None
) -> dict[str, str]:
    return {**recipe.base_env, **variant.extra_env, **(env or {}), API_KEY_ENV: api_key}


def build_command(
    recipe: Recipe,
    variant: RecipeVariant,
    container_model_path: str,
    served_model_name: str,
    overrides: Overrides,
    fitted_gpu_memory_utilization: float | None = None,
) -> list[str]:
    args = without_flag([*recipe.base_args, *variant.extra_args], SERVED_NAME_FLAG)
    for key, value in overrides.params.items():
        spec = OVERRIDES[key]
        args = _set_flag(args, spec.flag, spec.serialize(value))
    if fitted_gpu_memory_utilization is not None and flag_value(args, GPU_UTIL_FLAG) is None:
        args += [GPU_UTIL_FLAG, str(fitted_gpu_memory_utilization)]
    user_flags = {normalize_flag(tok) for tok in [*args, *overrides.extra_args]}
    if REASONING_FLAG not in user_flags:
        reasoning_args = default_reasoning_args(recipe, variant)
        if any(flag.split(".", 1)[0] == TEMPLATE_KWARGS_FLAG for flag in user_flags):
            reasoning_args = reasoning_args[:2]
        args += reasoning_args
    args += overrides.extra_args
    return [
        "--model", container_model_path,
        "--host", "0.0.0.0",
        "--port", str(docker_ops.CONTAINER_PORT),
        SERVED_NAME_FLAG, served_model_name,
        *args,
    ]


def find_model_path(db: Session, recipe_id: str, variant_name: str) -> str | None:
    row = db.scalar(
        select(Download)
        .where(
            Download.recipe_id == recipe_id,
            Download.variant_name == variant_name,
            Download.status == DownloadStatus.COMPLETED,
        )
        .order_by(Download.created_at.desc())
    )
    if row is None:
        return None
    if models_service.check_weights(Path(row.dest_path)).state != "ok":
        return None
    return row.dest_path


class DockerUnavailableError(Exception):
    ...


def _docker_used_ports() -> set[int]:
    try:
        return docker_ops.used_host_ports(docker_ops.make_client())
    except Exception as exc:  # noqa: BLE001
        raise DockerUnavailableError(str(exc)) from exc


def _occupying(column, exclude_id: str | None = None):
    query = select(column).where(
        (Deployment.status.not_in(SETTLED_STATUSES)) | (Deployment.container_id.is_not(None))
    )
    if exclude_id is not None:
        query = query.where(Deployment.id != exclude_id)
    return query


def _db_used_ports(db: Session, exclude_id: str | None = None) -> set[int]:
    return set(db.scalars(_occupying(Deployment.port, exclude_id)).all())


def container_name_for(model_id: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", model_id.lower()).strip("-")
    return f"vllm-{slug}" if slug else "vllm-unnamed"


def default_served_model_name(model_id: str) -> str:
    return model_id.rsplit("/", 1)[-1]


def _db_used_container_names(db: Session, exclude_id: str | None = None) -> set[str]:
    rows = db.scalars(_occupying(Deployment.container_name, exclude_id)).all()
    return {name for name in rows if name}


def _docker_used_container_names() -> set[str]:
    try:
        return docker_ops.used_container_names(docker_ops.make_client())
    except Exception as exc:  # noqa: BLE001
        raise DockerUnavailableError(str(exc)) from exc


def _owner_of(db: Session, column, value) -> str | None:
    return db.scalar(
        _occupying(Deployment.served_model_name).where(column == value).limit(1)
    )


class PrecheckWarning(BaseModel):
    key: str
    params: dict


def _docker_image_present(tag: str) -> bool | None:
    try:
        return docker_ops.image_exists(docker_ops.make_client(), tag)
    except Exception:  # noqa: BLE001
        return None


def _explicit_gpu_utilization(
    recipe: Recipe, variant: RecipeVariant, overrides: Overrides
) -> float | None:
    if "gpu_memory_utilization" in overrides.params:
        return float(overrides.params["gpu_memory_utilization"])
    args = [*recipe.base_args, *variant.extra_args]
    value = flag_value(args, GPU_UTIL_FLAG)
    return None if value is None else float(value)


def _without_own_vram(
    db: Session, settings: Settings, hardware: HardwareInfo, deployment_id: str
) -> HardwareInfo:
    row = db.get(Deployment, deployment_id)
    if row is None or row.status != DeploymentStatus.RUNNING or not row.container_id:
        return hardware
    vram = processes.measure(
        settings, hardware, [(row.id, row.container_id, json.loads(row.gpu_indices))]
    )[row.id]
    own = vram.used_mb_by_gpu or vram.allocated_mb_by_gpu or {}
    gpus = [
        g.model_copy(update={"vram_used_mb": max(0, g.vram_used_mb - own.get(g.index, 0))})
        for g in hardware.gpus
    ]
    return hardware.model_copy(update={"gpus": gpus})


class DeployPrecheck(BaseModel):
    ok: bool
    error_key: str | None
    error_params: dict | None
    model_ready: bool
    gpu_indices: list[int]
    gpu_name: str | None
    port: int | None
    image_tag: str
    vram_required_gb: float
    vram_free_gb: float
    warnings: list[PrecheckWarning] = []


def precheck(
    db: Session,
    settings: Settings,
    recipe: Recipe,
    variant_name: str,
    port_override: int | None = None,
    exclude_deployment_id: str | None = None,
    overrides: Overrides | None = None,
) -> DeployPrecheck:
    variant = next(v for v in recipe.variants if v.name == variant_name)
    ov = overrides or Overrides()
    image_tag = resolve_image_tag(settings, variant, ov.image_tag)
    warnings: list[PrecheckWarning] = []
    hardware = detect_hardware(settings)
    if exclude_deployment_id is not None:
        hardware = _without_own_vram(db, settings, hardware, exclude_deployment_id)
    free_gb = round(
        sum((g.vram_total_mb - g.vram_used_mb) for g in hardware.gpus) / 1024, 1
    )
    model_ready = find_model_path(db, recipe.id, variant_name) is not None

    def _fail(error_key: str, error_params: dict, **rest) -> DeployPrecheck:
        return DeployPrecheck(
            ok=False, error_key=error_key, error_params=error_params,
            model_ready=model_ready, gpu_indices=[], gpu_name=None, port=None,
            image_tag=image_tag, vram_required_gb=variant.vram_minimum_gb,
            vram_free_gb=free_gb, warnings=warnings, **rest,
        )

    try:
        docker_names = _docker_used_container_names()
        docker_ports = _docker_used_ports()
    except DockerUnavailableError:
        return _fail(errors.DOCKER_UNAVAILABLE, {})
    own = db.get(Deployment, exclude_deployment_id) if exclude_deployment_id else None
    if own is not None and own.container_id:
        docker_names.discard(own.container_name)
        docker_ports.discard(own.port)
    if _docker_image_present(image_tag) is False:
        warnings.append(PrecheckWarning(
            key=i18n_keys.DEPLOY_WARNING_IMAGE_NOT_LOCAL, params={"tag": image_tag}
        ))

    container_name = container_name_for(variant.model_id)
    if container_name in _db_used_container_names(db, exclude_deployment_id) | docker_names:
        owner = _owner_of(db, Deployment.container_name, container_name)
        return _fail(
            errors.CONTAINER_NAME_CONFLICT,
            {"name": container_name, **({"occupied_by": owner} if owner else {})},
        )

    gpu_count = gpu_assign.required_gpu_count(recipe, variant, ov.extra_args)
    gpu_indices = gpu_assign.assign_gpus(hardware, gpu_count, variant.vram_minimum_gb)
    gpu_name = hardware.gpus[0].name if hardware.gpus else None
    if gpu_indices is None:
        return DeployPrecheck(
            ok=False, error_key=errors.VRAM_INSUFFICIENT,
            error_params={"required_gb": variant.vram_minimum_gb, "free_gb": free_gb},
            model_ready=model_ready, gpu_indices=[], gpu_name=gpu_name, port=None,
            image_tag=image_tag, vram_required_gb=variant.vram_minimum_gb,
            vram_free_gb=free_gb, warnings=warnings,
        )

    utilization = _explicit_gpu_utilization(recipe, variant, ov)
    if utilization is not None:
        warnings += [
            PrecheckWarning(key=i18n_keys.DEPLOY_WARNING_VRAM_OVER_FREE, params=params)
            for params in gpu_assign.utilization_shortfalls(hardware, gpu_indices, utilization)
        ]

    occupied = _db_used_ports(db, exclude_deployment_id) | docker_ports
    try:
        port = ports.allocate_port(
            settings.deploy_port_min, settings.deploy_port_max, occupied, port_override
        )
    except ports.PortConflictError as exc:
        owner = _owner_of(db, Deployment.port, exc.port)
        return DeployPrecheck(
            ok=False, error_key=errors.PORT_CONFLICT,
            error_params={"port": exc.port, **({"occupied_by": owner} if owner else {})},
            model_ready=model_ready, gpu_indices=gpu_indices, gpu_name=gpu_name,
            port=None, image_tag=image_tag,
            vram_required_gb=variant.vram_minimum_gb, vram_free_gb=free_gb,
            warnings=warnings,
        )
    except ports.PortRangeExhaustedError as exc:
        return DeployPrecheck(
            ok=False, error_key=errors.PORT_CONFLICT,
            error_params={"range_min": exc.port_min, "range_max": exc.port_max},
            model_ready=model_ready, gpu_indices=gpu_indices, gpu_name=gpu_name,
            port=None, image_tag=image_tag,
            vram_required_gb=variant.vram_minimum_gb, vram_free_gb=free_gb,
            warnings=warnings,
        )

    return DeployPrecheck(
        ok=True, error_key=None, error_params=None, model_ready=model_ready,
        gpu_indices=gpu_indices, gpu_name=gpu_name, port=port, image_tag=image_tag,
        vram_required_gb=variant.vram_minimum_gb, vram_free_gb=free_gb, warnings=warnings,
    )


class DeploymentNotFoundError(Exception):
    pass


class InvalidStateError(Exception):
    pass


class StopFailedError(Exception):
    pass


class StartFailedError(Exception):
    pass


class RegenerateFailedError(Exception):
    pass


class DeleteFailedError(Exception):
    pass


class ContainerExitedError(Exception):
    def __init__(self, exit_code: int | None) -> None:
        super().__init__(f"container exited: {exit_code}")
        self.exit_code = exit_code


async def _send(deployment_id: str, cmd) -> bool:
    from app.deployments import supervisor

    sup = supervisor.get(deployment_id)
    if sup is None:
        return False
    sup.send(cmd)
    try:
        await cmd.future
    except supervisor.SupervisorGone:
        return False
    return True


async def create_deployment(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    recipe: Recipe,
    variant_name: str,
    port: int | None = None,
    served_model_name: str | None = None,
    overrides: Overrides | None = None,
) -> Deployment:
    variant = next(v for v in recipe.variants if v.name == variant_name)
    ov = overrides or Overrides()
    async with _admission:
        check = await asyncio.to_thread(
            precheck, db, settings, recipe, variant_name, port_override=port, overrides=ov
        )
        model_path = await asyncio.to_thread(find_model_path, db, recipe.id, variant_name)
        row = _insert_deployment(
            db, recipe, variant, ov, check, model_path or "", port, served_model_name
        )
        if row.status == DeploymentStatus.PENDING:
            from app.deployments import supervisor

            supervisor.spawn(
                row.id, session_factory, settings,
                mode=supervisor.SupervisorMode.DEPLOY, recipe=recipe, variant=variant,
            )
        return row


def _insert_deployment(
    db: Session,
    recipe: Recipe,
    variant: RecipeVariant,
    ov: Overrides,
    check: DeployPrecheck,
    model_path: str,
    port: int | None,
    served_model_name: str | None,
) -> Deployment:
    now = int(time.time())
    deployment_id = uuid.uuid4().hex
    api_key = secrets.token_urlsafe(24)
    served = served_model_name or default_served_model_name(variant.model_id)
    container_name = container_name_for(variant.model_id)
    row = Deployment(
        id=deployment_id,
        recipe_id=recipe.id,
        variant_name=variant.name,
        model_path=model_path,
        port=check.port if check.port is not None else (port or 0),
        served_model_name=served,
        engine_overrides=dump_overrides(ov) if not ov.is_empty() else None,
        gpu_indices=json.dumps(check.gpu_indices),
        api_key_encrypted=crypto.encrypt_token(db, api_key),
        container_id=None,
        container_name=container_name,
        image_tag=check.image_tag,
        status=DeploymentStatus.PENDING,
        error_key=None,
        error_params=None,
        created_at=now,
        updated_at=now,
    )
    if not check.model_ready:
        row.status = DeploymentStatus.FAILED
        row.error_key = errors.MODEL_FILES_MISSING
        row.error_params = json.dumps({})
        row.failed_at = now
    elif not check.ok:
        row.status = DeploymentStatus.FAILED
        row.error_key = check.error_key
        row.error_params = json.dumps(check.error_params)
        row.failed_at = now
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


async def stop(db: Session, settings: Settings, deployment_id: str) -> Deployment:
    from app.deployments import supervisor

    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if row.status != DeploymentStatus.RUNNING:
        raise InvalidStateError(row.status)
    if await _send(deployment_id, supervisor.Stop()):
        db.expire_all()
        return db.get(Deployment, deployment_id)
    db.refresh(row)
    if row.status != DeploymentStatus.RUNNING:
        raise InvalidStateError(row.status)
    row.status = DeploymentStatus.STOPPING
    row.updated_at = int(time.time())
    db.commit()
    await streams.publish(deployment_id, streams.event(DeploymentStatus.STOPPING))
    try:
        cli = await asyncio.to_thread(docker_ops.make_client)
        await asyncio.to_thread(
            docker_ops.stop_container, cli, row.container_id,
            settings.deploy_stop_timeout_seconds,
        )
    except Exception as exc:  # noqa: BLE001
        row.status = DeploymentStatus.RUNNING
        row.updated_at = int(time.time())
        db.commit()
        await streams.publish(deployment_id, streams.event(DeploymentStatus.RUNNING))
        raise StopFailedError(str(exc)) from exc
    row.status = DeploymentStatus.STOPPED
    row.started_at = None
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    await streams.publish(deployment_id, streams.event(DeploymentStatus.STOPPED))
    return row


async def start(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    recipe: Recipe,
    deployment_id: str,
) -> Deployment:
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if row.status not in SETTLED_STATUSES:
        raise InvalidStateError(row.status)
    if row.container_id is None:
        return await retry(db, session_factory, settings, recipe, deployment_id)
    container_id = row.container_id
    try:
        cli = await asyncio.to_thread(docker_ops.make_client)
        await asyncio.to_thread(docker_ops.start_container, cli, container_id)
    except docker.errors.NotFound:
        row.container_id = None
        db.commit()
        return await retry(db, session_factory, settings, recipe, deployment_id)
    except Exception as exc:  # noqa: BLE001
        logger.exception("start deployment %s failed", deployment_id)
        raise StartFailedError(str(exc)) from exc
    row.status = DeploymentStatus.CHECKING_HEALTH
    row.error_key = None
    row.error_params = None
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    from app.deployments import supervisor

    supervisor.spawn(
        deployment_id, session_factory, settings, mode=supervisor.SupervisorMode.START
    )
    return row


async def cancel(db: Session, settings: Settings, deployment_id: str) -> Deployment:
    from app.deployments import supervisor

    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if row.status not in CANCELLABLE_STATUSES:
        raise InvalidStateError(row.status)
    if await _send(deployment_id, supervisor.Cancel()):
        db.expire_all()
        return db.get(Deployment, deployment_id)
    db.refresh(row)
    if row.status not in CANCELLABLE_STATUSES:
        raise InvalidStateError(row.status)
    if row.container_id:
        try:
            cli = await asyncio.to_thread(docker_ops.make_client)
            await asyncio.to_thread(docker_ops.stop_and_remove, cli, row.container_id)
        except Exception as exc:  # noqa: BLE001
            raise StopFailedError(str(exc)) from exc
        row.container_id = None
    row.status = DeploymentStatus.STOPPED
    row.updated_at = int(time.time())
    db.commit()
    db.refresh(row)
    await streams.publish(deployment_id, streams.event(DeploymentStatus.STOPPED))
    return row


async def retry(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    recipe: Recipe,
    deployment_id: str,
    port: int | None = None,
    served_model_name: str | None = None,
    overrides: Overrides | None = None,
) -> Deployment:
    async with _admission:
        db.expire_all()
        row = db.get(Deployment, deployment_id)
        if row is None:
            raise DeploymentNotFoundError(deployment_id)
        if row.status not in SETTLED_STATUSES:
            raise InvalidStateError(row.status)
        if row.container_id:
            try:
                cli = await asyncio.to_thread(docker_ops.make_client)
                await asyncio.to_thread(docker_ops.stop_and_remove, cli, row.container_id)
            except Exception as exc:  # noqa: BLE001
                logger.exception("remove container of deployment %s failed", deployment_id)
                raise StartFailedError(str(exc)) from exc
            row.container_id = None
            db.commit()

        variant = next(v for v in recipe.variants if v.name == row.variant_name)
        check = await asyncio.to_thread(
            precheck, db, settings, recipe, row.variant_name,
            port_override=port or row.port or None, exclude_deployment_id=row.id,
            overrides=(
                overrides if overrides is not None else parse_overrides(row.engine_overrides)
            ),
        )
        model_path = await asyncio.to_thread(find_model_path, db, recipe.id, row.variant_name)

        row.smoke_result = None
        if port is not None:
            row.port = port
        if served_model_name:
            row.served_model_name = served_model_name
        if overrides is not None:
            row.engine_overrides = (
                dump_overrides(overrides) if not overrides.is_empty() else None
            )
        row.updated_at = int(time.time())
        if not check.model_ready or not check.ok:
            row.failure_log, row.failed_at = None, row.updated_at
        if not check.model_ready:
            row.status, row.error_key, row.error_params = (
                DeploymentStatus.FAILED, errors.MODEL_FILES_MISSING, json.dumps({})
            )
        elif not check.ok:
            row.status, row.error_key, row.error_params = (
                DeploymentStatus.FAILED, check.error_key, json.dumps(check.error_params)
            )
        else:
            row.model_path = model_path or row.model_path
            row.port = check.port
            row.image_tag = check.image_tag
            row.gpu_indices = json.dumps(check.gpu_indices)
            row.status, row.error_key, row.error_params = DeploymentStatus.PENDING, None, None
        db.commit()
        db.refresh(row)
        if row.status == DeploymentStatus.PENDING:
            from app.deployments import supervisor

            supervisor.spawn(
                row.id, session_factory, settings,
                mode=supervisor.SupervisorMode.DEPLOY, recipe=recipe, variant=variant,
            )
        return row


async def update_config(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    recipe: Recipe,
    deployment_id: str,
    *,
    port: int | None,
    served_model_name: str | None,
    overrides: Overrides,
) -> Deployment:
    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if row.status == DeploymentStatus.RUNNING:
        await stop(db, settings, deployment_id)
    elif row.status not in SETTLED_STATUSES:
        raise InvalidStateError(row.status)
    return await retry(
        db, session_factory, settings, recipe, deployment_id,
        port=port, served_model_name=served_model_name, overrides=overrides,
    )


async def regenerate_api_key(
    db: Session,
    session_factory: sessionmaker[Session],
    settings: Settings,
    recipe: Recipe,
    deployment_id: str,
) -> Deployment:
    from app.deployments import supervisor

    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if row.status not in {DeploymentStatus.RUNNING, DeploymentStatus.STOPPED}:
        raise InvalidStateError(row.status)
    variant = next(v for v in recipe.variants if v.name == row.variant_name)
    if await _send(deployment_id, supervisor.Regenerate(recipe, variant)):
        db.expire_all()
        return db.get(Deployment, deployment_id)
    db.refresh(row)
    if row.status not in {DeploymentStatus.RUNNING, DeploymentStatus.STOPPED}:
        raise InvalidStateError(row.status)
    was_stopped = row.status == DeploymentStatus.STOPPED
    if row.container_id:
        try:
            cli = await asyncio.to_thread(docker_ops.make_client)
            await asyncio.to_thread(docker_ops.stop_and_remove, cli, row.container_id)
        except Exception as exc:  # noqa: BLE001
            raise RegenerateFailedError(str(exc)) from exc
        row.container_id = None
    row.api_key_encrypted = crypto.encrypt_token(db, secrets.token_urlsafe(24))
    row.error_key, row.error_params = None, None
    row.started_at = None
    row.updated_at = int(time.time())
    if was_stopped:
        db.commit()
        db.refresh(row)
        return row
    row.status = DeploymentStatus.PENDING
    db.commit()
    db.refresh(row)
    await streams.publish(deployment_id, streams.event(DeploymentStatus.PENDING))
    supervisor.spawn(
        deployment_id, session_factory, settings,
        mode=supervisor.SupervisorMode.DEPLOY, recipe=recipe, variant=variant,
    )
    return row


async def delete(db: Session, settings: Settings, deployment_id: str) -> None:
    from app.deployments import supervisor

    row = db.get(Deployment, deployment_id)
    if row is None:
        raise DeploymentNotFoundError(deployment_id)
    if await _send(deployment_id, supervisor.Delete()):
        return
    async with _admission:
        if await _send(deployment_id, supervisor.Delete()):
            return
        db.expire_all()
        row = db.get(Deployment, deployment_id)
        if row is None:
            raise DeploymentNotFoundError(deployment_id)
        if row.container_id:
            try:
                cli = await asyncio.to_thread(docker_ops.make_client)
                await asyncio.to_thread(docker_ops.remove_container, cli, row.container_id)
            except Exception as exc:  # noqa: BLE001
                raise DeleteFailedError(str(exc)) from exc
        db.delete(row)
        db.commit()
    await streams.publish(deployment_id, streams.event(DeploymentStatus.DELETED))
