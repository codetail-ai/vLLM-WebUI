import asyncio
import re
import threading
import time
from collections.abc import Iterator
from contextlib import suppress
from datetime import datetime
from enum import StrEnum
from pathlib import Path

import docker
from docker.types import DeviceRequest, Mount
from docker.utils import parse_repository_tag

from app.config import Settings

LABEL_MANAGED = "managed-by"
LABEL_DEPLOYMENT = "deployment-id"
LABEL_BENCHMARK = "benchmark-run"
CONTAINER_PORT = 8000
_DOCKER_TIMESTAMP = re.compile(rb"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?Z ")


def make_client() -> docker.DockerClient:
    return docker.from_env()


def image_exists(cli: docker.DockerClient, tag: str) -> bool:
    try:
        cli.images.get(tag)
        return True
    except docker.errors.ImageNotFound:
        return False


def local_image_tags(cli: docker.DockerClient, repo: str) -> set[str]:
    prefix = f"{repo}:"
    return {
        ref.removeprefix(prefix)
        for image in cli.images.list(name=repo)
        for ref in image.tags
        if ref.startswith(prefix)
    }


async def pull_image(cli: docker.DockerClient, tag: str) -> None:
    canceled = threading.Event()

    def _pull() -> None:
        repo, version = parse_repository_tag(tag)
        for _ in cli.api.pull(repo, tag=version or "latest", stream=True):
            if canceled.is_set():
                return
        cli.images.get(tag)

    try:
        await asyncio.to_thread(_pull)
    finally:
        canceled.set()


def used_host_ports(cli: docker.DockerClient) -> set[int]:
    ports: set[int] = set()
    for container in cli.containers.list(all=True, ignore_removed=True):
        bindings = (container.attrs.get("HostConfig") or {}).get("PortBindings") or {}
        for binds in bindings.values():
            for bind in binds or []:
                with suppress(TypeError, ValueError):
                    ports.add(int(bind.get("HostPort")))
    return ports


def used_container_names(cli: docker.DockerClient) -> set[str]:
    names: set[str] = set()
    for container in cli.containers.list(all=True, ignore_removed=True):
        names.update(n.lstrip("/") for n in (container.attrs.get("Names") or []))
        if container.name:
            names.add(container.name.lstrip("/"))
    return names


def model_mount(settings: Settings, dest_path: str) -> tuple[Mount, str]:
    dest = Path(dest_path).resolve()
    models_root = settings.models_dir.resolve()
    if dest.is_relative_to(models_root):
        target_path = f"/models/{dest.relative_to(models_root).as_posix()}".rstrip("/")
        if target_path == "/models/.":
            target_path = "/models"
        if settings.models_volume:
            source, mount_type = settings.models_volume, "volume"
        else:
            source, mount_type = str(models_root), "bind"
        mount = Mount(target="/models", source=source, type=mount_type, read_only=True)
        return mount, target_path
    return Mount(target="/localmodel", source=str(dest), type="bind", read_only=True), "/localmodel"


def create_container(
    cli: docker.DockerClient,
    settings: Settings,
    *,
    deployment_id: str,
    name: str,
    image_tag: str,
    command: list[str],
    environment: dict[str, str],
    host_port: int,
    gpu_indices: list[int],
    mount: Mount,
) -> str:
    kwargs: dict = {}
    if not settings.mock_gpu:
        kwargs["device_requests"] = [
            DeviceRequest(device_ids=[str(i) for i in gpu_indices], capabilities=[["gpu"]])
        ]
    if settings.docker_network:
        kwargs["network"] = settings.docker_network
    container = cli.containers.create(
        image_tag,
        command=command,
        name=name,
        detach=True,
        labels={LABEL_MANAGED: settings.docker_managed_label, LABEL_DEPLOYMENT: deployment_id},
        environment=environment,
        ports={f"{CONTAINER_PORT}/tcp": host_port},
        mounts=[mount],
        restart_policy={"Name": "unless-stopped"},
        **kwargs,
    )
    return container.id


def start_container(cli: docker.DockerClient, container_id: str) -> None:
    cli.containers.get(container_id).start()


def stop_container(cli: docker.DockerClient, container_id: str, timeout: int = 30) -> None:
    cli.containers.get(container_id).stop(timeout=timeout)


class ContainerState(StrEnum):
    RESTARTING = "restarting"
    RUNNING = "running"
    EXITED = "exited"
    DEAD = "dead"


DEAD_STATES = frozenset({ContainerState.EXITED, ContainerState.DEAD})
REVIVED_STATES = frozenset({ContainerState.RESTARTING, ContainerState.RUNNING})


def container_state(cli: docker.DockerClient, container_id: str) -> tuple[str, int | None]:
    state = cli.containers.get(container_id).attrs["State"]
    return state["Status"], state.get("ExitCode")


def try_container_state(
    cli: docker.DockerClient, container_id: str
) -> tuple[str, int | None] | None:
    try:
        return container_state(cli, container_id)
    except docker.errors.NotFound:
        return None


def container_oom_killed(cli: docker.DockerClient, container_id: str) -> bool:
    with suppress(docker.errors.NotFound):
        return bool(cli.containers.get(container_id).attrs["State"].get("OOMKilled"))
    return False


def container_restart_count(cli: docker.DockerClient, container_id: str) -> int:
    with suppress(docker.errors.NotFound):
        return int(cli.containers.get(container_id).attrs.get("RestartCount", 0))
    return 0


def container_started_at(cli: docker.DockerClient, container_id: str) -> str:
    return cli.containers.get(container_id).attrs["State"]["StartedAt"]


def list_managed_containers(cli: docker.DockerClient, settings: Settings) -> list:
    return cli.containers.list(
        all=True, ignore_removed=True,
        filters={"label": f"{LABEL_MANAGED}={settings.docker_managed_label}"},
    )


def iter_die_events(
    cli: docker.DockerClient, settings: Settings, since: float | None = None
) -> Iterator[dict]:
    filters = {
        "type": "container",
        "event": "die",
        "label": f"{LABEL_MANAGED}={settings.docker_managed_label}",
    }
    yield from cli.events(decode=True, filters=filters, since=since)


def open_log_stream(cli: docker.DockerClient, container_id: str):
    return cli.containers.get(container_id).logs(stream=True, follow=True, timestamps=True)


def iter_log_entries(stream) -> Iterator[tuple[int, str]]:
    ts = int(time.time())
    buffer = b""
    line_start = True
    for chunk in stream:
        stamp = _DOCKER_TIMESTAMP.match(chunk)
        if stamp:
            chunk = chunk[stamp.end():]
            if line_start:
                ts = int(datetime.fromisoformat(stamp[1].decode() + "+00:00").timestamp())
        line_start = chunk.endswith(b"\n")
        buffer += chunk
        *lines, buffer = buffer.replace(b"\r\n", b"\n").replace(b"\r", b"\n").split(b"\n")
        for line in lines:
            if line:
                yield ts, line.decode(errors="replace")
    if buffer:
        yield ts, buffer.decode(errors="replace")


def tail_logs(
    cli: docker.DockerClient, container_id: str, lines: int, *, skip_restarted_run: bool = False
) -> str:
    with suppress(docker.errors.NotFound):
        container = cli.containers.get(container_id)
        state = container.attrs["State"]
        until = None
        if (
            skip_restarted_run
            and state["Status"] == ContainerState.RUNNING
            and container.attrs.get("RestartCount", 0) > 0
        ):
            until = datetime.fromisoformat(state["StartedAt"]).timestamp()
        return container.logs(tail=lines, until=until).decode(errors="replace")
    return ""


def container_ip(cli: docker.DockerClient, container_id: str) -> str:
    networks = cli.containers.get(container_id).attrs["NetworkSettings"]["Networks"]
    for network in networks.values():
        if network.get("IPAddress"):
            return network["IPAddress"]
    return ""


def container_pids_and_args(
    cli: docker.DockerClient, container_id: str
) -> tuple[set[int], list[str]]:
    container = cli.containers.get(container_id)
    top = container.top()
    column = top["Titles"].index("PID")
    pids = {int(row[column]) for row in top.get("Processes") or []}
    return pids, list(container.attrs.get("Args") or [])


def stop_and_remove(cli: docker.DockerClient, container_id: str) -> None:
    with suppress(docker.errors.NotFound):
        container = cli.containers.get(container_id)
        with suppress(docker.errors.APIError):
            container.stop(timeout=10)
        container.remove(force=True)


def remove_container(cli: docker.DockerClient, container_id: str) -> None:
    with suppress(docker.errors.NotFound):
        cli.containers.get(container_id).remove(force=True)
