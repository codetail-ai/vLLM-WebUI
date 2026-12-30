import asyncio
from contextlib import suppress
from dataclasses import dataclass
from typing import Protocol

import docker

from app.benchmarks import guidellm
from app.config import Settings
from app.deployments import docker_ops

LEVEL_TIMEOUT_MARGIN_SECONDS = 300
LOG_TAIL_LINES = 40


@dataclass(frozen=True)
class TargetInfo:
    ip: str
    args: list[str]
    started_at: str


@dataclass(frozen=True)
class LevelJob:
    run_id: str
    concurrency: int
    prompt_tokens: int
    output_tokens: int
    seconds: int
    seed: int
    target: str
    model: str
    api_key: str
    model_path: str


class RunnerError(Exception):
    ...


class Runner(Protocol):
    async def inspect(self, container_id: str) -> TargetInfo | None:
        ...

    async def run_level(self, job: LevelJob) -> str:
        ...

    async def remove_leftovers(self) -> None:
        ...


class DockerRunner:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    async def inspect(self, container_id: str) -> TargetInfo | None:
        cli = await asyncio.to_thread(docker_ops.make_client)
        try:
            container = await asyncio.to_thread(cli.containers.get, container_id)
        except docker.errors.NotFound:
            return None
        attrs = container.attrs
        if attrs["State"]["Status"] != docker_ops.ContainerState.RUNNING:
            return None
        ip = next(
            (n["IPAddress"] for n in attrs["NetworkSettings"]["Networks"].values()
             if n.get("IPAddress")),
            "",
        )
        return TargetInfo(ip=ip, args=list(attrs.get("Args") or []),
                          started_at=attrs["State"]["StartedAt"])

    async def run_level(self, job: LevelJob) -> str:
        cli = await asyncio.to_thread(docker_ops.make_client)
        if not await asyncio.to_thread(docker_ops.image_exists, cli, guidellm.IMAGE):
            try:
                await docker_ops.pull_image(cli, guidellm.IMAGE)
            except docker.errors.APIError as exc:
                raise RunnerError(f"pull {guidellm.IMAGE}: {exc}") from exc
        mount, tokenizer = docker_ops.model_mount(self._settings, job.model_path)
        kwargs: dict = {}
        if self._settings.docker_network:
            kwargs["network"] = self._settings.docker_network
        creating = asyncio.create_task(asyncio.to_thread(
            cli.containers.create,
            guidellm.IMAGE,
            entrypoint=["/bin/sh", "-c"],
            command=[guidellm.SCRIPT],
            name=f"vllm-webui-benchmark-{job.run_id[:8]}-c{job.concurrency}",
            detach=True,
            labels={
                docker_ops.LABEL_MANAGED: self._settings.docker_managed_label,
                docker_ops.LABEL_BENCHMARK: job.run_id,
            },
            environment=guidellm.environment(
                target=job.target, model=job.model, tokenizer=tokenizer, api_key=job.api_key,
                concurrency=job.concurrency, prompt_tokens=job.prompt_tokens,
                output_tokens=job.output_tokens, seconds=job.seconds, seed=job.seed,
            ),
            mounts=[mount],
            tmpfs={"/results": "mode=1777"},
            **kwargs,
        ))
        try:
            container = await asyncio.shield(creating)
            await asyncio.to_thread(container.start)
            try:
                result = await asyncio.to_thread(
                    container.wait, timeout=job.seconds + LEVEL_TIMEOUT_MARGIN_SECONDS
                )
            except Exception as exc:  # noqa: BLE001
                raise RunnerError(f"wait for load generator: {exc}") from exc
            if result.get("StatusCode") != 0:
                tail = await asyncio.to_thread(container.logs, tail=LOG_TAIL_LINES)
                raise RunnerError(
                    f"load generator exited with {result.get('StatusCode')}: "
                    + tail.decode(errors="replace")
                )
            logs = await asyncio.to_thread(container.logs, stdout=True, stderr=False)
            try:
                return guidellm.extract_result(logs.decode(errors="replace"))
            except ValueError as exc:
                raise RunnerError(str(exc)) from exc
        finally:
            removing = asyncio.create_task(_remove_created(cli, creating))
            while not removing.done():
                with suppress(asyncio.CancelledError):
                    await asyncio.wait({removing})

    async def remove_leftovers(self) -> None:
        cli = await asyncio.to_thread(docker_ops.make_client)
        for container in await asyncio.to_thread(list_benchmark_containers, cli, self._settings):
            await asyncio.to_thread(docker_ops.remove_container, cli, container.id)


async def _remove_created(cli: docker.DockerClient, creating: asyncio.Task) -> None:
    with suppress(Exception):  # noqa: BLE001
        container = await creating
        await asyncio.to_thread(docker_ops.remove_container, cli, container.id)


def list_benchmark_containers(cli: docker.DockerClient, settings: Settings) -> list:
    return cli.containers.list(all=True, ignore_removed=True, filters={"label": [
        f"{docker_ops.LABEL_MANAGED}={settings.docker_managed_label}", docker_ops.LABEL_BENCHMARK,
    ]})

