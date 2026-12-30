import asyncio
import json
import threading
import time
import uuid

import docker
import httpx
import pytest
from conftest import login
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.models import Deployment
from app.deployments import docker_ops, errors, service, supervisor
from app.deployments.statuses import DeploymentStatus
from app.models import crypto

RECIPE_ID = "qwen/qwen3.5-4b"
TARGET = {"recipe_id": RECIPE_ID, "variant_name": "default"}


def _recipe(app):
    return next(r for r in app.state.recipe_snapshot.recipes if r.id == RECIPE_ID)


def _seed(app, **overrides) -> str:
    now = int(time.time())
    with app.state.session_factory() as db:
        fields = dict(
            id=uuid.uuid4().hex, **TARGET, model_path="/m", port=8100, served_model_name="x",
            engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted=crypto.encrypt_token(db, "k"), container_id="cid-1",
            container_name="n", image_tag="t", status=DeploymentStatus.FAILED, error_key=None,
            error_params=None, started_at=None, created_at=now, updated_at=now,
        )
        fields.update(overrides)
        db.add(Deployment(**fields))
        db.commit()
    return fields["id"]


def _row(app, deployment_id: str) -> Deployment | None:
    with app.state.session_factory() as db:
        return db.get(Deployment, deployment_id)


def _daemon_down(*args, **kwargs):
    raise docker.errors.DockerException("daemon down")


@pytest.fixture
def free_host(monkeypatch):
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(docker_ops, "used_host_ports", lambda cli: set())
    monkeypatch.setattr(docker_ops, "used_container_names", lambda cli: set())
    monkeypatch.setattr(docker_ops, "image_exists", lambda cli, tag: True)
    monkeypatch.setattr(docker_ops, "stop_and_remove", lambda cli, cid: None)
    monkeypatch.setattr(docker_ops, "remove_container", lambda cli, cid: None)
    monkeypatch.setattr(service, "find_model_path", lambda *args: "/m")


@pytest.fixture
def spawned(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(supervisor, "spawn", lambda dep_id, *args, **kwargs: calls.append(dep_id))
    return calls


@pytest.mark.parametrize("path,method", [
    ("/api/deployments", "POST"),
    ("/api/deployments/{id}/retry", "POST"),
    ("/api/deployments/{id}/config", "PUT"),
])
def test_other_requests_are_served_while_docker_is_slow(make_app, monkeypatch, path, method):
    app = make_app()
    dep_id = _seed(app, container_id=None)
    asking, release = threading.Event(), threading.Event()

    def _slow_client():
        asking.set()
        release.wait(10)
        raise docker.errors.DockerException("daemon down")

    monkeypatch.setattr(docker_ops, "make_client", _slow_client)

    async def scenario():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            await client.post(
                "/api/auth/setup", json={"username": "admin1", "password": "correct-horse-8"}
            )
            deploying = asyncio.create_task(
                client.request(method, path.format(id=dep_id), json=TARGET)
            )
            try:
                assert await asyncio.to_thread(asking.wait, 5)
                health = await asyncio.wait_for(client.get("/api/health"), timeout=2)
                assert health.status_code == 200
                assert not deploying.done()
            finally:
                release.set()
            assert (await deploying).status_code == 200

    asyncio.run(scenario())


def test_a_slow_retry_check_does_not_hold_the_database_write_lock(
    make_app, monkeypatch, free_host, spawned
):
    app = make_app()
    dep_id, other = _seed(app), _seed(app, container_id="cid-2")
    checking, release = threading.Event(), threading.Event()

    def _slow_ports(cli):
        checking.set()
        release.wait(10)
        return set()

    monkeypatch.setattr(docker_ops, "used_host_ports", _slow_ports)

    async def scenario():
        with app.state.session_factory() as db:
            retrying = asyncio.create_task(service.retry(
                db, app.state.session_factory, Settings(), _recipe(app), dep_id, port=8150
            ))
            try:
                assert await asyncio.to_thread(checking.wait, 5)
                started = time.monotonic()
                with app.state.session_factory() as writer:
                    writer.get(Deployment, other).port = 8160
                    writer.commit()
                assert time.monotonic() - started < 1
            finally:
                release.set()
            await retrying

    asyncio.run(scenario())
    assert _row(app, dep_id).port == 8150


def test_concurrent_creates_do_not_both_get_the_same_container_name(
    make_app, free_host, spawned
):
    app = make_app()

    async def create():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, Settings(), _recipe(app), "default"
            )
            return row.status, row.error_key

    async def scenario():
        return await asyncio.gather(create(), create())

    results = asyncio.run(scenario())
    assert sorted(results, key=str) == sorted([
        (DeploymentStatus.PENDING, None),
        (DeploymentStatus.FAILED, errors.CONTAINER_NAME_CONFLICT),
    ], key=str)
    assert len(spawned) == 1


def test_concurrent_retries_start_the_deployment_once(make_app, free_host, spawned):
    app = make_app()
    dep_id = _seed(app)

    async def retry():
        with app.state.session_factory() as db:
            return await service.retry(
                db, app.state.session_factory, Settings(), _recipe(app), dep_id
            )

    async def scenario():
        return await asyncio.gather(retry(), retry(), return_exceptions=True)

    results = asyncio.run(scenario())
    assert sum(isinstance(r, service.InvalidStateError) for r in results) == 1
    assert spawned == [dep_id]
    assert _row(app, dep_id).status == DeploymentStatus.PENDING


def test_deleting_during_a_retry_check_leaves_nothing_behind(
    make_app, monkeypatch, free_host
):
    app = make_app()
    dep_id = _seed(app)
    checking, release = threading.Event(), threading.Event()

    def _slow_ports(cli):
        checking.set()
        release.wait(10)
        return set()

    async def _idle_deploy(self):
        await asyncio.sleep(30)

    monkeypatch.setattr(docker_ops, "used_host_ports", _slow_ports)
    monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _idle_deploy)

    async def scenario():
        with app.state.session_factory() as db, app.state.session_factory() as other:
            retrying = asyncio.create_task(service.retry(
                db, app.state.session_factory, Settings(), _recipe(app), dep_id
            ))
            assert await asyncio.to_thread(checking.wait, 5)
            deleting = asyncio.create_task(service.delete(other, Settings(), dep_id))
            await asyncio.sleep(0.05)
            release.set()
            await asyncio.wait_for(retrying, timeout=5)
            await asyncio.wait_for(deleting, timeout=5)
            assert supervisor.get(dep_id) is None

    asyncio.run(scenario())
    assert _row(app, dep_id) is None


@pytest.mark.parametrize("action", ["stop", "regenerate"])
def test_a_crash_noticed_while_the_command_waits_is_not_overwritten(
    make_app, monkeypatch, free_host, spawned, action
):
    app = make_app()
    dep_id = _seed(app, status=DeploymentStatus.RUNNING)
    monkeypatch.setattr(docker_ops, "stop_container", lambda *args: None)

    async def _crashed_first(deployment_id, cmd):
        with app.state.session_factory() as db:
            row = db.get(Deployment, deployment_id)
            row.status = DeploymentStatus.FAILED
            row.error_key = errors.RUNTIME_OOM
            row.error_params = json.dumps({})
            db.commit()
        return False

    monkeypatch.setattr(service, "_send", _crashed_first)

    async def scenario():
        with app.state.session_factory() as db:
            with pytest.raises(service.InvalidStateError):
                if action == "stop":
                    await service.stop(db, Settings(), dep_id)
                else:
                    await service.regenerate_api_key(
                        db, app.state.session_factory, Settings(), _recipe(app), dep_id
                    )

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.RUNTIME_OOM)
    assert spawned == []


@pytest.mark.parametrize("status,method,path,detail", [
    (DeploymentStatus.FAILED, "POST", "retry", "deployments.start_failed"),
    (DeploymentStatus.STOPPED, "PUT", "config", "deployments.start_failed"),
    (DeploymentStatus.CHECKING_HEALTH, "POST", "cancel", "deployments.stop_failed"),
])
def test_unreachable_docker_is_a_readable_error(
    make_app, monkeypatch, status, method, path, detail
):
    app = make_app()
    monkeypatch.setattr(docker_ops, "make_client", _daemon_down)
    dep_id = _seed(app, status=status)
    with TestClient(app, raise_server_exceptions=False) as client:
        login(client)
        resp = client.request(method, f"/api/deployments/{dep_id}/{path}", json={})
    assert (resp.status_code, resp.json()["detail"]) == (502, detail)
    row = _row(app, dep_id)
    assert (row.status, row.container_id) == (status, "cid-1")


@pytest.mark.parametrize("port", [0, -5, 65536, 10**20])
@pytest.mark.parametrize("method,path", [
    ("POST", "/api/deployments/precheck"),
    ("POST", "/api/deployments"),
    ("POST", "/api/deployments/{id}/retry"),
    ("PUT", "/api/deployments/{id}/config"),
])
def test_ports_outside_the_valid_range_are_rejected(
    make_app, free_host, spawned, method, path, port
):
    app = make_app()
    dep_id = _seed(app)
    with TestClient(app, raise_server_exceptions=False) as client:
        login(client)
        resp = client.request(method, path.format(id=dep_id), json={**TARGET, "port": port})
    assert resp.status_code == 400
    assert _row(app, dep_id).port == 8100


def test_create_assigns_as_many_gpus_as_the_custom_tensor_parallel_size(
    make_app, free_host, spawned
):
    app = make_app(MOCK_GPU_COUNT="2")
    with TestClient(app) as client:
        login(client)
        resp = client.post(
            "/api/deployments", json={**TARGET, "extra_args": "--tensor-parallel-size 2"}
        )
    assert resp.json()["gpu_indices"] == [0, 1]
