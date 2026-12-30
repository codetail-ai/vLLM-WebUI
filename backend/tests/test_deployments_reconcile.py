import asyncio
import json
import time
import uuid
from contextlib import suppress
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
from conftest import TEST_MANAGED_LABEL
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.models import Deployment, Download
from app.deployments import docker_ops, errors, reconcile, service, supervisor
from app.deployments.statuses import DeploymentStatus
from app.models import crypto
from app.models.statuses import DownloadStatus

LABELS = {"managed-by": TEST_MANAGED_LABEL}


def _get_recipe(app, recipe_id: str):
    return next(r for r in app.state.recipe_snapshot.recipes if r.id == recipe_id)


def _seed_completed_download(app, settings, recipe_id: str, variant_name: str):
    dest = settings.models_dir / recipe_id / variant_name
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "config.json").write_text("{}")
    (dest / "model.safetensors").write_bytes(b"x")
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Download(
            id=uuid.uuid4().hex, recipe_id=recipe_id, variant_name=variant_name,
            source="hf", repo_id="seed", dest_path=str(dest), status=DownloadStatus.COMPLETED,
            fail_reason=None, retry_count=0, bytes_done=1, bytes_total=1,
            hf_token_encrypted=None, created_at=now, updated_at=now,
        ))
        db.commit()
    return dest


def _make_deploy_app(make_app, stub_image, tmp_path, **env):
    return make_app(
        VLLM_IMAGE_OVERRIDE=stub_image, DEPLOY_HEALTH_POLL_SECONDS="0.2",
        MODELS_DIR=str(tmp_path / "models"), **env
    )


async def _wait_terminal(app, deployment_id: str, timeout: float = 45.0) -> str:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.2)
        with app.state.session_factory() as db:
            status = db.get(Deployment, deployment_id).status
        if status in service.SETTLED_STATUSES | {DeploymentStatus.RUNNING}:
            return status
    return status


def _seed_row(app, api_key: str = "sk-test", **overrides) -> str:
    now = int(time.time())
    with app.state.session_factory() as db:
        fields = dict(
            id=uuid.uuid4().hex, recipe_id="qwen/qwen3.5-4b", variant_name="default",
            model_path="/m", port=8100, served_model_name="x", engine_overrides=None,
            gpu_indices="[0]", api_key_encrypted=crypto.encrypt_token(db, api_key),
            container_id=None, container_name=None, image_tag="t", status=DeploymentStatus.RUNNING,
            error_key=None, error_params=None, started_at=None, created_at=now, updated_at=now,
        )
        fields.update(overrides)
        db.add(Deployment(**fields))
        db.commit()
    return fields["id"]


def _status(app, dep_id: str) -> tuple[str, str | None, dict | None]:
    with app.state.session_factory() as db:
        row = db.get(Deployment, dep_id)
        params = json.loads(row.error_params) if row.error_params else None
        return row.status, row.error_key, params


def _run_stub(docker_client, stub_image, dep_id: str, **env):
    return docker_client.containers.run(
        stub_image, detach=True,
        labels={**LABELS, "deployment-id": dep_id}, environment=env,
    )


def _wait_stub_ready(container, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        container.reload()
        if container.status == docker_ops.ContainerState.RUNNING:
            ip = docker_ops.container_ip(container.client, container.id)
            url = f"http://{ip}:{docker_ops.CONTAINER_PORT}/health"
            with suppress(httpx.HTTPError):
                if httpx.get(url, timeout=1).is_success:
                    return
        time.sleep(0.2)
    raise AssertionError(f"stub container not ready within {timeout}s")


def test_orphan_container_removed(make_app, docker_client, stub_image, clean_containers):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED, container_id=None)
    container = _run_stub(docker_client, stub_image, dep_id)
    asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
    assert docker_client.containers.list(all=True, filters={"id": container.id}) == []
    assert _status(app, dep_id)[0] == DeploymentStatus.STOPPED


def _reconcile_with_listing(app, monkeypatch, list_containers) -> list[str]:
    removed: list[str] = []
    monkeypatch.setattr(docker_ops, "make_client", object)
    monkeypatch.setattr(docker_ops, "list_managed_containers", list_containers)
    monkeypatch.setattr(docker_ops, "remove_container", lambda cli, cid: removed.append(cid))
    monkeypatch.setattr(docker_ops, "try_container_state", lambda cli, cid: None)
    asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
    return removed


def _labelled(dep_id: str) -> SimpleNamespace:
    return SimpleNamespace(id="new-cid", labels={**LABELS, "deployment-id": dep_id})


def test_container_recorded_while_listing_is_not_an_orphan(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.FAILED)

    def _list(cli, settings):
        with app.state.session_factory() as db:
            db.get(Deployment, dep_id).container_id = "new-cid"
            db.commit()
        return [_labelled(dep_id)]

    assert _reconcile_with_listing(app, monkeypatch, _list) == []


def test_container_its_supervisor_has_not_recorded_yet_is_not_an_orphan(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STARTING_CONTAINER)

    class Busy:
        def send(self, cmd):
            cmd.future.set_result(None)

    monkeypatch.setattr(supervisor, "get", lambda d: Busy() if d == dep_id else None)
    assert _reconcile_with_listing(app, monkeypatch, lambda *a: [_labelled(dep_id)]) == []


def test_container_without_a_row_or_supervisor_is_an_orphan(make_app, monkeypatch):
    removed = _reconcile_with_listing(make_app(), monkeypatch, lambda *a: [_labelled("gone")])
    assert removed == ["new-cid"]


def test_benchmark_container_is_not_treated_as_orphan(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    container = docker_client.containers.run(
        stub_image, detach=True, labels={**LABELS, docker_ops.LABEL_BENCHMARK: "run1"},
    )
    asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
    assert docker_client.containers.list(all=True, filters={"id": container.id}) != []


def test_running_with_healthy_container_stays_running(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    container = None
    try:
        dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)
        container = _run_stub(docker_client, stub_image, dep_id)
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.container_id = container.id
            db.commit()
        _wait_stub_ready(container)
        asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
        assert _status(app, dep_id)[0] == DeploymentStatus.RUNNING
    finally:
        if container is not None:
            container.remove(force=True)


def test_running_with_exit_zero_container_becomes_stopped(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)
    container = _run_stub(docker_client, stub_image, dep_id)
    try:
        _wait_stub_ready(container)
        container.stop(timeout=10)
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.container_id = container.id
            db.commit()
        asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
        assert _status(app, dep_id)[0] == DeploymentStatus.STOPPED
    finally:
        container.remove(force=True)


def test_running_with_missing_container_fails(make_app, docker_client):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="deadbeef" * 8)
    asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
    status, key, params = _status(app, dep_id)
    assert status == DeploymentStatus.FAILED
    assert key == errors.RUNTIME_EXIT
    assert params == {"missing": True}


def test_running_alive_but_never_healthy_again_marks_unresponsive_after_the_timeout(
    make_app, monkeypatch, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def _fail_probe(self):
        return False

    async def _never_healthy(self):
        await asyncio.sleep(3600)

    async def deploy_then_reconcile():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            cid = db.get(Deployment, dep_id).container_id
        cls = supervisor.DeploymentSupervisor
        monkeypatch.setattr(cls, "_probe_health", _fail_probe)
        monkeypatch.setattr(cls, "_wait_healthy", _never_healthy)
        monkeypatch.setattr(cls, "_startup_timeout_seconds", lambda self: 1)
        await reconcile.reconcile(app.state.session_factory, settings)
        await asyncio.sleep(0.5)
        assert _status(app, dep_id)[0] == DeploymentStatus.CHECKING_HEALTH
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.FAILED
        return dep_id, cid

    dep_id, cid = asyncio.run(deploy_then_reconcile())
    status, key, params = _status(app, dep_id)
    assert status == DeploymentStatus.FAILED
    assert key == errors.RUNTIME_EXIT
    assert params == {"unresponsive": True}
    container = docker_client.containers.get(cid)
    assert container.attrs["State"]["Status"] in docker_ops.DEAD_STATES


def test_stopping_with_alive_container_reissues_stop(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPING)
    container = _run_stub(docker_client, stub_image, dep_id)
    try:
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.container_id = container.id
            db.commit()
        asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
        assert _status(app, dep_id)[0] == DeploymentStatus.STOPPED
        container.reload()
        assert container.status == docker_ops.ContainerState.EXITED
    finally:
        container.remove(force=True)


def test_midstate_with_alive_container_takes_over_checking_health(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    container = _run_stub(docker_client, stub_image, dep_id)
    try:
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.container_id = container.id
            db.commit()

        async def scenario():
            await reconcile.reconcile(
                app.state.session_factory, Settings(deploy_health_poll_seconds=0.2)
            )
            return await _wait_terminal(app, dep_id)

        status = asyncio.run(scenario())
        assert status == DeploymentStatus.RUNNING
        assert _status(app, dep_id)[0] == DeploymentStatus.RUNNING
    finally:
        container.remove(force=True)


def test_stopped_row_with_unhealthy_live_container_gets_stopped(
    make_app, monkeypatch, docker_client, stub_image, clean_containers
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED)
    container = _run_stub(docker_client, stub_image, dep_id)

    async def _fail_probe(self):
        return False

    monkeypatch.setattr(supervisor.DeploymentSupervisor, "_probe_health", _fail_probe)
    try:
        deadline = time.time() + 20
        while time.time() < deadline:
            container.reload()
            if container.status == docker_ops.ContainerState.RUNNING:
                break
            time.sleep(0.2)
        with app.state.session_factory() as db:
            db.get(Deployment, dep_id).container_id = container.id
            db.commit()
        asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
        container.reload()
        assert container.status in docker_ops.DEAD_STATES
        assert _status(app, dep_id) == (DeploymentStatus.STOPPED, None, None)
    finally:
        container.remove(force=True)


def test_failed_row_with_live_container_gets_stopped(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.FAILED, error_key=errors.RUNTIME_EXIT)
    container = _run_stub(docker_client, stub_image, dep_id)
    try:
        deadline = time.time() + 20
        while time.time() < deadline:
            container.reload()
            if container.status == docker_ops.ContainerState.RUNNING:
                break
            time.sleep(0.2)
        with app.state.session_factory() as db:
            db.get(Deployment, dep_id).container_id = container.id
            db.commit()
        asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
        container.reload()
        assert container.status in docker_ops.DEAD_STATES
        assert _status(app, dep_id)[0] == DeploymentStatus.FAILED
    finally:
        container.remove(force=True)


def test_stopped_with_missing_container_stays_stopped(make_app, docker_client):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED, container_id="deadbeef" * 8)
    asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
    status, key, params = _status(app, dep_id)
    assert (status, key, params) == (DeploymentStatus.STOPPED, None, None)
    with app.state.session_factory() as db:
        assert db.get(Deployment, dep_id).container_id is None


def test_midstate_pending_without_container_fails(make_app, docker_client):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PENDING, container_id=None)
    asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
    status, key, params = _status(app, dep_id)
    assert status == DeploymentStatus.FAILED
    assert key == errors.RUNTIME_EXIT
    assert params == {"missing": True}


def test_restart_reconciles_externally_stopped_deployment(
    make_app, docker_client, stub_image, clean_containers, tmp_path
):
    app1 = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app1, "qwen/qwen3.5-4b")
    _seed_completed_download(app1, settings, recipe.id, "default")

    async def deploy():
        with app1.state.session_factory() as db:
            row = await service.create_deployment(
                db, app1.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_terminal(app1, dep_id) == DeploymentStatus.RUNNING
        with app1.state.session_factory() as db:
            return dep_id, db.get(Deployment, dep_id).container_id

    dep_id, cid = asyncio.run(deploy())
    docker_client.containers.get(cid).stop(timeout=10)

    app2 = _make_deploy_app(make_app, stub_image, tmp_path, LIFECYCLE_ENABLED="1")
    with TestClient(app2):
        assert _status(app2, dep_id)[0] == DeploymentStatus.STOPPED


def test_reconcile_row_deleted_mid_pass_is_skipped(make_app, docker_client):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="deadbeef" * 8)
    deleted_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        ids = [dep_id, deleted_id]
        with app.state.session_factory() as db:
            row = db.get(Deployment, deleted_id)
            db.delete(row)
            db.commit()
        settings = Settings()
        for did in ids:
            sup = supervisor.spawn(
                did, app.state.session_factory, settings, mode=supervisor.SupervisorMode.TAKEOVER,
            )
            await sup.settled.wait()

    asyncio.run(scenario())
    status, key, params = _status(app, dep_id)
    assert status == DeploymentStatus.FAILED
    assert key == errors.RUNTIME_EXIT
    assert params == {"missing": True}


def test_midstate_with_live_task_does_not_take_over(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    container = _run_stub(docker_client, stub_image, dep_id)
    try:
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.container_id = container.id
            db.commit()

        class _FakeSupervisor:
            def __init__(self):
                self.sent: list = []

            def send(self, cmd):
                self.sent.append(cmd)
                if not cmd.future.done():
                    cmd.future.set_result(None)

        fake_sup = _FakeSupervisor()

        async def scenario():
            supervisor._supervisors[dep_id] = fake_sup
            try:
                await reconcile.reconcile(
                    app.state.session_factory, Settings(deploy_health_poll_seconds=0.2)
                )
                assert len(fake_sup.sent) == 1
                assert isinstance(fake_sup.sent[0], supervisor.Reprobe)
            finally:
                supervisor._supervisors.pop(dep_id, None)

        asyncio.run(scenario())
        assert _status(app, dep_id)[0] == DeploymentStatus.CHECKING_HEALTH
    finally:
        container.remove(force=True)


def test_parse_docker_time():
    assert supervisor._parse_docker_time("2026-07-13T02:30:00.123456789Z") == int(
        datetime(2026, 7, 13, 2, 30, 0, 123456, tzinfo=UTC).timestamp()
    )
    assert supervisor._parse_docker_time("2026-07-13T02:30:00Z") == int(
        datetime(2026, 7, 13, 2, 30, tzinfo=UTC).timestamp()
    )
    assert supervisor._parse_docker_time("0001-01-01T00:00:00Z") is None
    assert supervisor._parse_docker_time("") is None
    assert supervisor._parse_docker_time("garbage") is None


def test_external_start_backfills_started_at(
    make_app, docker_client, stub_image, clean_containers
):
    app = make_app()
    container = None
    try:
        dep_id = _seed_row(app, status=DeploymentStatus.STOPPED)
        container = _run_stub(docker_client, stub_image, dep_id)
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.container_id = container.id
            db.commit()
        _wait_stub_ready(container)
        asyncio.run(reconcile.reconcile(app.state.session_factory, Settings()))
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
        assert row.status == DeploymentStatus.RUNNING
        assert row.started_at is not None
        assert abs(row.started_at - int(time.time())) < 300
    finally:
        if container is not None:
            with suppress(Exception):
                container.remove(force=True)
