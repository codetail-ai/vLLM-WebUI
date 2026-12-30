import asyncio
import json
import logging
import re
import secrets
import time
from contextlib import suppress
from datetime import datetime
from enum import StrEnum

import docker
import httpx
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.db.models import Deployment
from app.deployments import docker_ops, errors, gpu_assign, service, streams
from app.deployments.overrides import Overrides, dump_overrides, parse_overrides
from app.deployments.statuses import DeploymentStatus
from app.hardware.service import detect_hardware
from app.models import crypto
from app.recipes.models import Recipe, RecipeVariant

logger = logging.getLogger(__name__)

AUTO_RESTART_PROBE_SECONDS = 2.0
AUTO_RESTART_PROBE_INTERVAL_SECONDS = 0.2
MAX_AUTO_RESTARTS = 3

FAILURE_LOG_LINES = 200
_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")

HEALTH_STALL_SECONDS = 300
_HEALTH_POLL_LOG_MARKERS = ("GET /health", "GET /v1/models")

SMOKE_MAX_TOKENS = 16
SMOKE_TIMEOUT_SECONDS = 120.0
SMOKE_BODY_LIMIT = 500


class SupervisorMode(StrEnum):
    DEPLOY = "deploy"
    START = "start"
    TAKEOVER = "takeover"
    RECOVER = "recover"


class SupervisorGone(Exception):
    ...


class Command:
    def __init__(self) -> None:
        self.future: asyncio.Future = asyncio.get_running_loop().create_future()


class Stop(Command):
    pass


class Cancel(Command):
    pass


class Delete(Command):
    pass


class Reprobe(Command):
    pass


class Regenerate(Command):
    def __init__(self, recipe: Recipe, variant: RecipeVariant) -> None:
        super().__init__()
        self.recipe = recipe
        self.variant = variant


class DieEvent:
    def __init__(self, container_id: str, exit_code: int) -> None:
        self.container_id = container_id
        self.exit_code = exit_code


_supervisors: dict[str, "DeploymentSupervisor"] = {}


def get(deployment_id: str) -> "DeploymentSupervisor | None":
    return _supervisors.get(deployment_id)


def spawn(
    deployment_id: str,
    session_factory: sessionmaker[Session],
    settings: Settings,
    *,
    mode: SupervisorMode,
    recipe: Recipe | None = None,
    variant: RecipeVariant | None = None,
) -> "DeploymentSupervisor":
    sup = DeploymentSupervisor(
        deployment_id, session_factory, settings, mode=mode, recipe=recipe, variant=variant
    )
    old = _supervisors.get(deployment_id)
    if old is not None and old.task is not None and not old.task.done():
        old.task.cancel()
        sup._predecessor = old.task
    _supervisors[deployment_id] = sup
    sup.task = asyncio.create_task(sup.run())
    return sup


async def shutdown() -> None:
    sups = [sup for sup in list(_supervisors.values()) if sup.task is not None]
    for sup in sups:
        sup.task.cancel()
    for sup in sups:
        with suppress(asyncio.CancelledError, Exception):
            await sup.task


def _parse_docker_time(value: str) -> int | None:
    if not value or value.startswith("0001-"):
        return None
    trimmed = re.sub(r"\.(\d{1,6})\d*", r".\1", value)
    try:
        return int(datetime.fromisoformat(trimmed).timestamp())
    except ValueError:
        return None


class DeploymentSupervisor:
    def __init__(
        self,
        deployment_id: str,
        session_factory: sessionmaker[Session],
        settings: Settings,
        *,
        mode: SupervisorMode,
        recipe: Recipe | None = None,
        variant: RecipeVariant | None = None,
    ) -> None:
        self.deployment_id = deployment_id
        self.task: asyncio.Task | None = None
        self.settled = asyncio.Event()
        self._predecessor: asyncio.Task | None = None
        self._session_factory = session_factory
        self._settings = settings
        self._mode = mode
        self._recipe = recipe
        self._variant = variant
        self._queue: asyncio.Queue[Command | DieEvent] = asyncio.Queue()
        self._cli = None
        self._status = ""
        self._container_id: str | None = None
        self._api_key = ""
        self._port = 0
        self._served = ""
        self._restarts_baseline = 0

    def send(self, command: Command | DieEvent) -> None:
        self._queue.put_nowait(command)

    async def run(self) -> None:
        try:
            if self._predecessor is not None:
                await asyncio.wait({self._predecessor})
                self._predecessor = None
            try:
                self._cli = await asyncio.to_thread(docker_ops.make_client)
            except Exception:  # noqa: BLE001
                if self._mode == SupervisorMode.DEPLOY:
                    await self._fail(errors.IMAGE_PULL_FAILED, {"tag": self._image_tag()})
                return
            while True:
                alive = await self._supervise_pipeline()
                self.settled.set()
                if not alive:
                    return
                self._restarts_baseline = await self._read_restart_count()
                next_mode = await self._running_loop()
                if next_mode is None:
                    return
                self._mode = next_mode
        except Exception:  # noqa: BLE001
            logger.exception(
                "supervisor exited on an unexpected exception (deployment_id=%s, status=%s)",
                self.deployment_id, self._status,
            )
        finally:
            self.settled.set()
            self._close()

    def _close(self) -> None:
        if _supervisors.get(self.deployment_id) is self:
            del _supervisors[self.deployment_id]
        while True:
            try:
                cmd = self._queue.get_nowait()
            except asyncio.QueueEmpty:
                return
            if isinstance(cmd, Command) and not cmd.future.done():
                cmd.future.set_exception(SupervisorGone())

    async def _supervise_pipeline(self) -> bool:
        pipeline = asyncio.create_task(self._pipeline())
        try:
            while True:
                get_cmd = asyncio.ensure_future(self._queue.get())
                await asyncio.wait({get_cmd, pipeline}, return_when=asyncio.FIRST_COMPLETED)
                if not get_cmd.done():
                    get_cmd.cancel()
                    return pipeline.result()
                cmd = get_cmd.result()
                try:
                    if isinstance(cmd, DieEvent):
                        continue
                    if isinstance(cmd, Reprobe):
                        cmd.future.set_result(None)
                        continue
                    if isinstance(cmd, (Cancel, Delete)):
                        pipeline.cancel()
                        with suppress(asyncio.CancelledError):
                            await pipeline
                        await self._abort(cmd)
                        return False
                    cmd.future.set_exception(service.InvalidStateError(self._status))
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # noqa: BLE001
                    if isinstance(cmd, Command) and not cmd.future.done():
                        cmd.future.set_exception(exc)
                    raise
        except asyncio.CancelledError:
            pipeline.cancel()
            get_cmd.cancel()
            with suppress(asyncio.CancelledError):
                await pipeline
            with suppress(asyncio.CancelledError):
                self._queue.put_nowait(await get_cmd)
            raise

    async def _running_loop(self) -> SupervisorMode | None:
        while True:
            cmd = await self._queue.get()
            try:
                if isinstance(cmd, DieEvent):
                    if await self._handle_die(cmd):
                        return None
                elif isinstance(cmd, Stop):
                    if await self._handle_stop(cmd):
                        return None
                elif isinstance(cmd, Delete):
                    if await self._handle_delete(cmd):
                        return None
                elif isinstance(cmd, Regenerate):
                    if await self._handle_regenerate(cmd):
                        return SupervisorMode.DEPLOY
                elif isinstance(cmd, Reprobe):
                    leave, next_mode = await self._handle_reprobe(cmd)
                    if leave:
                        return next_mode
                elif isinstance(cmd, Cancel):
                    cmd.future.set_exception(
                        service.InvalidStateError(DeploymentStatus.RUNNING)
                    )
            except Exception as exc:  # noqa: BLE001
                if isinstance(cmd, Command) and not cmd.future.done():
                    cmd.future.set_exception(exc)
                raise

    async def _pipeline(self) -> bool:
        if self._mode == SupervisorMode.DEPLOY:
            return await self._deploy()
        if self._mode == SupervisorMode.START:
            if self._snapshot() is None:
                return False
            return await self._health_phase()
        if self._mode == SupervisorMode.RECOVER:
            return await self._health_phase(recovering=True)
        return await self._takeover()

    async def _deploy(self) -> bool:
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            model_path, host_port = row.model_path, row.port
            served = row.served_model_name
            self._served = served
            overrides = parse_overrides(row.engine_overrides)
            image_tag, container_name = row.image_tag, row.container_name
            gpu_indices = json.loads(row.gpu_indices)
            self._api_key = crypto.decrypt_token(db, row.api_key_encrypted)
            self._port = host_port

        self._update(status=DeploymentStatus.PULLING_IMAGE)
        await streams.publish(
            self.deployment_id, streams.event(DeploymentStatus.PULLING_IMAGE)
        )
        if not await asyncio.to_thread(docker_ops.image_exists, self._cli, image_tag):
            try:
                await docker_ops.pull_image(self._cli, image_tag)
            except Exception:  # noqa: BLE001
                await self._fail(errors.IMAGE_PULL_FAILED, {"tag": image_tag})
                return False

        self._update(status=DeploymentStatus.STARTING_CONTAINER)
        await streams.publish(
            self.deployment_id, streams.event(DeploymentStatus.STARTING_CONTAINER)
        )
        mount, container_model_path = docker_ops.model_mount(self._settings, model_path)
        hardware = await asyncio.to_thread(detect_hardware, self._settings)
        fitted = gpu_assign.fit_gpu_memory_utilization(hardware, gpu_indices)
        command = service.build_command(
            self._recipe, self._variant, container_model_path, served, overrides,
            fitted_gpu_memory_utilization=fitted,
        )
        try:
            creating = asyncio.create_task(asyncio.to_thread(
                docker_ops.create_container,
                self._cli, self._settings,
                deployment_id=self.deployment_id, name=container_name, image_tag=image_tag,
                command=command,
                environment=service.build_environment(
                    self._recipe, self._variant, self._api_key, overrides.env
                ),
                host_port=host_port, gpu_indices=gpu_indices, mount=mount,
            ))
            try:
                cid = await asyncio.shield(creating)
            except asyncio.CancelledError:
                with suppress(Exception):  # noqa: BLE001
                    self._container_id = await creating
                raise
            self._container_id = cid
            self._update(container_id=cid, fitted_gpu_memory_utilization=fitted)
            await asyncio.to_thread(docker_ops.start_container, self._cli, cid)
        except Exception as exc:  # noqa: BLE001
            key, params = errors.classify_start_error(str(exc), host_port)
            await self._fail(key, params)
            return False
        return await self._health_phase()

    async def _health_phase(self, recovering: bool = False) -> bool:
        timeout_seconds = self._startup_timeout_seconds()
        state = {"status": DeploymentStatus.CHECKING_HEALTH, "last_log_at": time.monotonic()}
        log_stream = streams.LogStream(self._container_id)
        log_stream.start()
        pump = asyncio.create_task(self._pump_logs(log_stream, state))
        smoke_reset = {} if recovering else {"smoke_result": None}
        self._update(status=DeploymentStatus.CHECKING_HEALTH, **smoke_reset)
        await streams.publish(
            self.deployment_id, streams.event(DeploymentStatus.CHECKING_HEALTH)
        )
        try:
            await asyncio.wait_for(self._wait_healthy(), timeout=timeout_seconds)
            if not recovering:
                smoke, smoke_error = await self._smoke_test()
                self._update(smoke_result=json.dumps(smoke))
                if smoke_error is not None:
                    state["status"] = DeploymentStatus.FAILED
                    await self._stop_container()
                    await self._fail(errors.SMOKE_FAILED, smoke_error)
                    return False
        except TimeoutError:
            state["status"] = DeploymentStatus.FAILED
            stalled = time.monotonic() - state["last_log_at"] > HEALTH_STALL_SECONDS
            with suppress(Exception):  # noqa: BLE001
                await asyncio.to_thread(
                    docker_ops.stop_container, self._cli, self._container_id,
                    self._settings.deploy_stop_timeout_seconds,
                )
            if recovering:
                await self._fail(errors.RUNTIME_EXIT, {"unresponsive": True})
                return False
            await self._fail(
                errors.HEALTH_TIMEOUT,
                {
                    "timeout_seconds": timeout_seconds,
                    "timeout_minutes": max(1, round(timeout_seconds / 60)),
                    "stalled": stalled,
                },
            )
            return False
        except (service.ContainerExitedError, docker.errors.NotFound) as exc:
            if recovering and await self._settle_if_dead():
                return False
            exit_code = getattr(exc, "exit_code", None)
            state["status"] = DeploymentStatus.FAILED
            crash_log = await self._capture_failure_log(skip_restarted_run=True)
            key, params = errors.classify_container_failure(
                exit_code, crash_log or "", self._port
            )
            with suppress(Exception):  # noqa: BLE001
                await asyncio.to_thread(
                    docker_ops.stop_container, self._cli, self._container_id,
                    self._settings.deploy_stop_timeout_seconds,
                )
            await self._fail(key, params, crash_log)
            return False
        finally:
            pump.cancel()
            log_stream.close()
            with suppress(asyncio.CancelledError):
                await log_stream.aclose()
        started_at = await self._container_started_epoch() if recovering else None
        self._update(
            status=DeploymentStatus.RUNNING, started_at=started_at or int(time.time())
        )
        await streams.publish(self.deployment_id, streams.event(DeploymentStatus.RUNNING))
        return True

    async def _takeover(self) -> bool:
        snap = self._snapshot()
        if snap is None:
            return False
        status, started_at = snap["status"], snap["started_at"]
        if status == DeploymentStatus.FAILED:
            return False

        state = None
        if self._container_id:
            state = await asyncio.to_thread(
                docker_ops.try_container_state, self._cli, self._container_id
            )
        alive = state is not None and state[0] not in docker_ops.DEAD_STATES

        if status == DeploymentStatus.STOPPING:
            if alive:
                await asyncio.to_thread(
                    docker_ops.stop_container, self._cli, self._container_id,
                    self._settings.deploy_stop_timeout_seconds,
                )
            self._update(status=DeploymentStatus.STOPPED, started_at=None)
            return False

        if status == DeploymentStatus.STOPPED:
            if alive and await self._probe_health():
                self._update(
                    status=DeploymentStatus.RUNNING,
                    started_at=await self._container_started_epoch(),
                )
                return True
            if alive:
                await self._stop_container()
            elif state is None:
                self._container_id = None
                self._update(container_id=None)
            return False

        if status == DeploymentStatus.RUNNING:
            if alive:
                if not await self._probe_health():
                    self.settled.set()
                    return await self._health_phase(recovering=True)
                if started_at is None:
                    self._update(started_at=await self._container_started_epoch())
                return True
            new_status, key, params = await self._classify_dead(
                state, DeploymentStatus.RUNNING
            )
            if new_status == DeploymentStatus.STOPPED:
                self._update(status=DeploymentStatus.STOPPED, started_at=None)
            else:
                await self._fail(key, params)
            return False

        if alive:
            self.settled.set()
            return await self._health_phase()
        _, key, params = await self._classify_dead(state, status)
        await self._fail(key, params)
        return False

    async def _handle_die(self, evt: DieEvent) -> bool:
        if evt.container_id != (self._container_id or ""):
            return False
        oom = await asyncio.to_thread(
            docker_ops.container_oom_killed, self._cli, evt.container_id
        )
        cut_restart_loop = False
        if await self._docker_took_over(evt.container_id):
            restarts = await self._read_restart_count()
            if restarts - self._restarts_baseline <= MAX_AUTO_RESTARTS:
                return False
            cut_restart_loop = True
        status, key, params = errors.classify_die(
            DeploymentStatus.RUNNING, evt.exit_code, oom
        )
        failure = (
            {
                "failure_log": await self._capture_failure_log(skip_restarted_run=True),
                "failed_at": int(time.time()),
            }
            if status == DeploymentStatus.FAILED else {}
        )
        self._update(
            status=status, error_key=key,
            error_params=json.dumps(params) if key else None,
            started_at=None, **failure,
        )
        await streams.publish(
            self.deployment_id, streams.event(status, key, params if key else None)
        )
        if cut_restart_loop:
            with suppress(Exception):  # noqa: BLE001
                await asyncio.to_thread(docker_ops.stop_container, self._cli, evt.container_id)
        return True

    async def _handle_stop(self, cmd: Stop) -> bool:
        self._update(status=DeploymentStatus.STOPPING)
        await streams.publish(self.deployment_id, streams.event(DeploymentStatus.STOPPING))
        try:
            await asyncio.to_thread(
                docker_ops.stop_container, self._cli, self._container_id,
                self._settings.deploy_stop_timeout_seconds,
            )
        except Exception as exc:  # noqa: BLE001
            self._update(status=DeploymentStatus.RUNNING)
            await streams.publish(self.deployment_id, streams.event(DeploymentStatus.RUNNING))
            cmd.future.set_exception(service.StopFailedError(str(exc)))
            return False
        self._update(status=DeploymentStatus.STOPPED, started_at=None)
        await streams.publish(self.deployment_id, streams.event(DeploymentStatus.STOPPED))
        cmd.future.set_result(None)
        return True

    async def _handle_delete(self, cmd: Delete) -> bool:
        if self._container_id:
            try:
                await asyncio.to_thread(
                    docker_ops.remove_container, self._cli, self._container_id
                )
            except Exception as exc:  # noqa: BLE001
                cmd.future.set_exception(service.DeleteFailedError(str(exc)))
                return False
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            if row is not None:
                db.delete(row)
                db.commit()
        await streams.publish(self.deployment_id, streams.event(DeploymentStatus.DELETED))
        cmd.future.set_result(None)
        return True

    async def _handle_regenerate(self, cmd: Regenerate) -> bool:
        if self._container_id:
            try:
                await asyncio.to_thread(
                    docker_ops.stop_and_remove, self._cli, self._container_id
                )
            except Exception as exc:  # noqa: BLE001
                cmd.future.set_exception(service.RegenerateFailedError(str(exc)))
                return False
        new_key = secrets.token_urlsafe(24)
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            row.api_key_encrypted = crypto.encrypt_token(db, new_key)
            row.status, row.error_key, row.error_params = DeploymentStatus.PENDING, None, None
            row.container_id = None
            row.started_at = None
            row.updated_at = int(time.time())
            db.commit()
        self._container_id = None
        self._status = DeploymentStatus.PENDING
        self._recipe, self._variant = cmd.recipe, cmd.variant
        await streams.publish(self.deployment_id, streams.event(DeploymentStatus.PENDING))
        cmd.future.set_result(None)
        return True

    async def _handle_reprobe(self, cmd: Reprobe) -> tuple[bool, SupervisorMode | None]:
        if await self._settle_if_dead():
            cmd.future.set_result(None)
            return True, None
        healthy = await self._probe_health()
        cmd.future.set_result(None)
        return (False, None) if healthy else (True, SupervisorMode.RECOVER)

    async def _settle_if_dead(self) -> bool:
        state = await asyncio.to_thread(
            docker_ops.try_container_state, self._cli, self._container_id
        )
        if state is not None and state[0] not in docker_ops.DEAD_STATES:
            return False
        new_status, key, params = await self._classify_dead(state, DeploymentStatus.RUNNING)
        if new_status == DeploymentStatus.STOPPED:
            self._update(status=DeploymentStatus.STOPPED, started_at=None)
            await streams.publish(self.deployment_id, streams.event(DeploymentStatus.STOPPED))
        else:
            await self._fail(key, params)
        return True

    async def _abort(self, cmd: Command) -> None:
        if self._container_id:
            try:
                await asyncio.to_thread(
                    docker_ops.stop_and_remove, self._cli, self._container_id
                )
            except Exception as exc:  # noqa: BLE001
                self._update(container_id=self._container_id)
                error = (
                    service.DeleteFailedError if isinstance(cmd, Delete)
                    else service.StopFailedError
                )
                cmd.future.set_exception(error(str(exc)))
                return
        if isinstance(cmd, Delete):
            with self._session_factory() as db:
                row = db.get(Deployment, self.deployment_id)
                if row is not None:
                    db.delete(row)
                    db.commit()
            await streams.publish(self.deployment_id, streams.event(DeploymentStatus.DELETED))
        else:
            self._container_id = None
            self._update(status=DeploymentStatus.STOPPED, container_id=None)
            await streams.publish(self.deployment_id, streams.event(DeploymentStatus.STOPPED))
        cmd.future.set_result(None)

    async def _wait_healthy(self) -> None:
        restarts_before = await asyncio.to_thread(
            docker_ops.container_restart_count, self._cli, self._container_id
        )
        async with httpx.AsyncClient(timeout=5) as http:
            while True:
                status, exit_code = await asyncio.to_thread(
                    docker_ops.container_state, self._cli, self._container_id
                )
                if status in docker_ops.DEAD_STATES:
                    raise service.ContainerExitedError(exit_code)
                restarts = await asyncio.to_thread(
                    docker_ops.container_restart_count, self._cli, self._container_id
                )
                if restarts > restarts_before:
                    raise service.ContainerExitedError(exit_code)
                ip = await asyncio.to_thread(
                    docker_ops.container_ip, self._cli, self._container_id
                )
                if ip:
                    with suppress(httpx.HTTPError):
                        base = f"http://{ip}:{docker_ops.CONTAINER_PORT}"
                        health = await http.get(f"{base}/health")
                        if health.status_code == 200:
                            models_resp = await http.get(
                                f"{base}/v1/models",
                                headers={"Authorization": f"Bearer {self._api_key}"},
                            )
                            if models_resp.status_code == 200:
                                return
                await asyncio.sleep(self._settings.deploy_health_poll_seconds)

    async def _pump_logs(self, log_stream: streams.LogStream, state: dict) -> None:
        async for ts, line in log_stream.lines():
            if not any(marker in line for marker in _HEALTH_POLL_LOG_MARKERS):
                state["last_log_at"] = time.monotonic()
            await streams.publish(
                self.deployment_id,
                streams.event(
                    state["status"],
                    log={"ts": ts, "line": line.replace(self._api_key, "***")},
                ),
            )

    async def _smoke_test(self) -> tuple[dict, dict | None]:
        ip = await asyncio.to_thread(docker_ops.container_ip, self._cli, self._container_id)
        started = time.monotonic()
        error: dict | None = None
        try:
            async with httpx.AsyncClient(timeout=SMOKE_TIMEOUT_SECONDS) as http:
                resp = await http.post(
                    f"http://{ip}:{docker_ops.CONTAINER_PORT}/v1/chat/completions",
                    headers={"Authorization": f"Bearer {self._api_key}"},
                    json={
                        "model": self._served,
                        "messages": [{"role": "user", "content": "Hi"}],
                        "max_tokens": SMOKE_MAX_TOKENS,
                    },
                )
            if resp.status_code != 200 or not _smoke_generated(resp):
                error = {"status_code": resp.status_code, "body": _truncate(resp.text)}
        except httpx.HTTPError as exc:
            error = {"body": _truncate(str(exc) or type(exc).__name__)}
        result = {
            "ok": error is None,
            "latency_ms": int((time.monotonic() - started) * 1000),
            "ran_at": int(time.time()),
        }
        return result, error

    async def _capture_failure_log(self, *, skip_restarted_run: bool = False) -> str | None:
        if self._cli is None or not self._container_id:
            return None
        try:
            tail = await asyncio.to_thread(
                docker_ops.tail_logs, self._cli, self._container_id, lines=FAILURE_LOG_LINES,
                skip_restarted_run=skip_restarted_run,
            )
        except Exception:  # noqa: BLE001
            return None
        text = _ANSI_RE.sub("", tail)
        return text.replace(self._api_key, "***") if self._api_key else text

    async def _read_restart_count(self) -> int:
        if not self._container_id:
            return 0
        return await asyncio.to_thread(
            docker_ops.container_restart_count, self._cli, self._container_id
        )

    async def _stop_container(self) -> None:
        if not self._container_id:
            return
        with suppress(Exception):  # noqa: BLE001
            await asyncio.to_thread(
                docker_ops.stop_container, self._cli, self._container_id,
                self._settings.deploy_stop_timeout_seconds,
            )

    async def _probe_health(self) -> bool:
        ip = await asyncio.to_thread(docker_ops.container_ip, self._cli, self._container_id)
        if not ip:
            return False
        base = f"http://{ip}:{docker_ops.CONTAINER_PORT}"
        try:
            async with httpx.AsyncClient(timeout=5) as http:
                if (await http.get(f"{base}/health")).status_code != 200:
                    return False
                resp = await http.get(
                    f"{base}/v1/models",
                    headers={"Authorization": f"Bearer {self._api_key}"},
                )
                return resp.status_code == 200
        except httpx.HTTPError:
            return False

    async def _docker_took_over(self, container_id: str) -> bool:
        deadline = time.monotonic() + AUTO_RESTART_PROBE_SECONDS
        while True:
            state = await asyncio.to_thread(
                docker_ops.try_container_state, self._cli, container_id
            )
            if state is None:
                return False
            if state[0] in docker_ops.REVIVED_STATES:
                return True
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(AUTO_RESTART_PROBE_INTERVAL_SECONDS)

    async def _classify_dead(
        self, state, db_status: str
    ) -> tuple[DeploymentStatus, str | None, dict]:
        if state is None:
            return DeploymentStatus.FAILED, errors.RUNTIME_EXIT, {"missing": True}
        exit_code = state[1] if state[1] is not None else -1
        oom = await asyncio.to_thread(
            docker_ops.container_oom_killed, self._cli, self._container_id
        )
        return errors.classify_die(db_status, exit_code, oom)

    async def _container_started_epoch(self) -> int | None:
        try:
            raw = await asyncio.to_thread(
                docker_ops.container_started_at, self._cli, self._container_id
            )
        except Exception:  # noqa: BLE001
            return None
        return _parse_docker_time(raw)

    def _snapshot(self) -> dict | None:
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            if row is None:
                return None
            self._status = row.status
            self._container_id = row.container_id
            self._port = row.port
            self._served = row.served_model_name
            self._api_key = crypto.decrypt_token(db, row.api_key_encrypted)
            return {"status": row.status, "started_at": row.started_at}

    def _startup_timeout_seconds(self) -> int:
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            minutes = (
                parse_overrides(row.engine_overrides).startup_timeout_minutes
                if row is not None else None
            )
        return minutes * 60 if minutes else self._settings.deploy_health_timeout_seconds

    def _image_tag(self) -> str:
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            return row.image_tag if row is not None else ""

    def _update(self, **fields) -> None:
        if "status" in fields:
            self._status = fields["status"]
        if fields.get("status", self._status) != DeploymentStatus.FAILED:
            fields["error_key"] = None
            fields["error_params"] = None
        with self._session_factory() as db:
            row = db.get(Deployment, self.deployment_id)
            if row is None:
                return
            for key, value in fields.items():
                setattr(row, key, value)
            if fields.get("status") == DeploymentStatus.RUNNING:
                row.last_good_overrides = row.engine_overrides or dump_overrides(Overrides())
            row.updated_at = int(time.time())
            db.commit()

    async def _fail(self, key: str, params: dict, failure_log: str | None = None) -> None:
        if failure_log is None:
            failure_log = await self._capture_failure_log()
        self._update(
            status=DeploymentStatus.FAILED, error_key=key,
            error_params=json.dumps(params), started_at=None,
            failure_log=failure_log, failed_at=int(time.time()),
        )
        await streams.publish(
            self.deployment_id, streams.event(DeploymentStatus.FAILED, key, params)
        )


def _truncate(text: str) -> str:
    return text if len(text) <= SMOKE_BODY_LIMIT else text[:SMOKE_BODY_LIMIT] + "…"


def _smoke_generated(resp: httpx.Response) -> bool:
    try:
        message = resp.json()["choices"][0]["message"]
    except (ValueError, KeyError, IndexError, TypeError):
        return False
    if not isinstance(message, dict):
        return False
    return any(
        message.get(field) for field in ("content", "reasoning_content", "reasoning", "tool_calls")
    )
