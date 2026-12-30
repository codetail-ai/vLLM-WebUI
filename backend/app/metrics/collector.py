import asyncio
import logging
import time
from collections import deque
from contextlib import suppress
from dataclasses import dataclass

import httpx
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.db.models import Deployment
from app.deployments import docker_ops
from app.deployments.statuses import DeploymentStatus
from app.hardware.service import GpuInfo, detect_hardware
from app.metrics.derive import Sample
from app.metrics.prometheus import parse_metrics

logger = logging.getLogger(__name__)

RETENTION_SECONDS = 3600
SCRAPE_TIMEOUT_SECONDS = 3.0


@dataclass(frozen=True)
class GpuSample:
    ts: float
    gpu: GpuInfo | None


_services: dict[str, deque[Sample]] = {}
_gpus: dict[int, deque[GpuSample]] = {}


def reset() -> None:
    _services.clear()
    _gpus.clear()


def service_samples(deployment_id: str) -> list[Sample]:
    return list(_services.get(deployment_id, ()))


def gpu_samples(index: int) -> list[GpuSample]:
    return list(_gpus.get(index, ()))


def _push(store: dict, key, sample, settings: Settings) -> None:
    maxlen = int(RETENTION_SECONDS / settings.metrics_scrape_seconds) + 1
    store.setdefault(key, deque(maxlen=maxlen)).append(sample)


def _running_targets(session_factory: sessionmaker) -> list[tuple[str, str]]:
    with session_factory() as db:
        rows = db.execute(
            select(Deployment.id, Deployment.container_id).where(
                Deployment.status == DeploymentStatus.RUNNING,
                Deployment.container_id.is_not(None),
            )
        ).all()
    return [(row.id, row.container_id) for row in rows]


def _resolve_ips(container_ids: list[str]) -> dict[str, str]:
    try:
        cli = docker_ops.make_client()
    except Exception:  # noqa: BLE001
        return {}
    ips = {}
    for cid in container_ids:
        with suppress(Exception):
            ips[cid] = docker_ops.container_ip(cli, cid)
    return ips


async def _fetch(http: httpx.AsyncClient, ip: str) -> str | None:
    if not ip:
        return None
    try:
        resp = await http.get(f"http://{ip}:{docker_ops.CONTAINER_PORT}/metrics")
    except httpx.HTTPError:
        return None
    return resp.text if resp.status_code == 200 else None


async def collect_once(
    session_factory: sessionmaker, settings: Settings, http: httpx.AsyncClient, now: float
) -> None:
    targets = await asyncio.to_thread(_running_targets, session_factory)
    ips = await asyncio.to_thread(_resolve_ips, [cid for _, cid in targets]) if targets else {}
    texts = await asyncio.gather(*(_fetch(http, ips.get(cid, "")) for _, cid in targets))
    for (deployment_id, _), text in zip(targets, texts, strict=True):
        scrape = parse_metrics(text) if text is not None else None
        _push(_services, deployment_id, Sample(now, scrape), settings)
    stale = [k for k, buf in _services.items() if buf[-1].ts < now - RETENTION_SECONDS]
    for deployment_id in stale:
        del _services[deployment_id]

    info = await asyncio.to_thread(detect_hardware, settings)
    if info.status == "ok":
        for gpu in info.gpus:
            _push(_gpus, gpu.index, GpuSample(now, gpu), settings)
    else:
        for index in list(_gpus):
            _push(_gpus, index, GpuSample(now, None), settings)


async def collect_loop(session_factory: sessionmaker, settings: Settings) -> None:
    async with httpx.AsyncClient(timeout=SCRAPE_TIMEOUT_SECONDS) as http:
        while True:
            try:
                await collect_once(session_factory, settings, http, time.time())
            except Exception:  # noqa: BLE001
                logger.exception("metrics collection tick failed")
            await asyncio.sleep(settings.metrics_scrape_seconds)
