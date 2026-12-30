import asyncio
from contextlib import suppress

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.db.models import Deployment
from app.deployments import docker_ops, supervisor
from app.deployments.statuses import DeploymentStatus
from app.parameters.service import effective_settings


async def _stop_if_running(cli, container_id: str | None, settings: Settings) -> None:
    if not container_id:
        return
    state = await asyncio.to_thread(docker_ops.try_container_state, cli, container_id)
    if state is None or state[0] in docker_ops.DEAD_STATES:
        return
    with suppress(Exception):  # noqa: BLE001
        await asyncio.to_thread(
            docker_ops.stop_container, cli, container_id,
            settings.deploy_stop_timeout_seconds,
        )


async def reconcile(session_factory: sessionmaker, settings: Settings) -> bool:
    try:
        cli = await asyncio.to_thread(docker_ops.make_client)
    except Exception:  # noqa: BLE001
        return False
    with session_factory() as db:
        settings = effective_settings(db, settings)
    containers = await asyncio.to_thread(docker_ops.list_managed_containers, cli, settings)
    with session_factory() as db:
        rows = db.scalars(select(Deployment)).all()
        infos = [(r.id, r.status, r.container_id) for r in rows]
        known = {r.container_id for r in rows if r.container_id}
    orphans = [
        container.id for container in containers
        if docker_ops.LABEL_BENCHMARK not in (container.labels or {})
        and container.id not in known
        and supervisor.get((container.labels or {}).get(docker_ops.LABEL_DEPLOYMENT)) is None
    ]
    for container_id in orphans:
        await asyncio.to_thread(docker_ops.remove_container, cli, container_id)
    for deployment_id, status, container_id in infos:
        sup = supervisor.get(deployment_id)
        if sup is not None:
            cmd = supervisor.Reprobe()
            sup.send(cmd)
            with suppress(supervisor.SupervisorGone):
                await cmd.future
            continue
        if status == DeploymentStatus.FAILED:
            await _stop_if_running(cli, container_id, settings)
            continue
        new_sup = supervisor.spawn(
            deployment_id, session_factory, settings, mode=supervisor.SupervisorMode.TAKEOVER
        )
        await new_sup.settled.wait()
    return True
