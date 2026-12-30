import asyncio
import time
import uuid

import pytest
from conftest import login
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.models import Deployment, Download
from app.deployments import docker_ops, errors, reconcile, service, streams, supervisor
from app.deployments.statuses import DeploymentStatus
from app.models import crypto
from app.models.statuses import DownloadStatus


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


def _make_deploy_app_no_docker(make_app, tmp_path, **env):
    return make_app(MODELS_DIR=str(tmp_path / "models"), **env)


async def _wait_terminal(app, deployment_id: str, timeout: float = 45.0) -> str:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.2)
        with app.state.session_factory() as db:
            status = db.get(Deployment, deployment_id).status
        if status in service.SETTLED_STATUSES | {DeploymentStatus.RUNNING}:
            return status
    return status


def _seed_row(app, **overrides) -> str:
    now = int(time.time())
    fields = dict(
        id=uuid.uuid4().hex, recipe_id="qwen/qwen3.5-4b", variant_name="default",
        model_path="/m", port=8100, served_model_name="x", engine_overrides=None,
        gpu_indices="[0]", api_key_encrypted="enc", container_id=None,
        container_name=None, image_tag="t", status=DeploymentStatus.RUNNING,
        error_key=None, error_params=None, started_at=None, created_at=now, updated_at=now,
    )
    fields.update(overrides)
    with app.state.session_factory() as db:
        db.add(Deployment(**fields))
        db.commit()
    return fields["id"]


def test_stop_rejects_non_running(make_app):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    with app.state.session_factory() as db:
        with pytest.raises(service.InvalidStateError):
            asyncio.run(service.stop(db, Settings(), dep_id))


def test_stop_not_found(make_app):
    app = make_app()
    with app.state.session_factory() as db:
        with pytest.raises(service.DeploymentNotFoundError):
            asyncio.run(service.stop(db, Settings(), "nope"))


def test_start_rejects_active_deployment(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)
    with app.state.session_factory() as db:
        with pytest.raises(service.InvalidStateError):
            asyncio.run(
                service.start(db, app.state.session_factory, Settings(), recipe, dep_id)
            )


def test_cancel_rejected_while_stopping(make_app):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPING, container_id="c1")
    with app.state.session_factory() as db:
        with pytest.raises(service.InvalidStateError):
            asyncio.run(service.cancel(db, Settings(), dep_id))


def test_start_rebuilds_when_container_missing(make_app, monkeypatch, tmp_path):
    from app.deployments import supervisor as sup_mod

    app = _make_deploy_app_no_docker(make_app, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED, container_id=None)

    modes: list[str] = []

    async def _noop_deploy(self):
        modes.append(self._mode)
        return False

    monkeypatch.setattr(sup_mod.DeploymentSupervisor, "_deploy", _noop_deploy)

    async def scenario():
        monkeypatch.setattr(sup_mod.docker_ops, "make_client", lambda: object())
        with app.state.session_factory() as db:
            row = await service.start(
                db, app.state.session_factory, settings, recipe, dep_id
            )
        sup = sup_mod.get(dep_id)
        if sup is not None:
            await asyncio.wait_for(sup.settled.wait(), timeout=5.0)
        return row.status

    assert asyncio.run(scenario()) == DeploymentStatus.PENDING
    assert modes == ["deploy"]


def test_start_rebuilds_when_recorded_container_vanished(make_app, monkeypatch, tmp_path):
    import docker

    from app.deployments import supervisor as sup_mod

    app = _make_deploy_app_no_docker(make_app, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED, container_id="gone")

    def _not_found(cli, container_id):
        raise docker.errors.NotFound("No such container: gone")

    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(service.docker_ops, "start_container", _not_found)
    monkeypatch.setattr(service.docker_ops, "stop_and_remove", _not_found)

    modes: list[str] = []

    async def _noop_deploy(self):
        modes.append(self._mode)
        return False

    monkeypatch.setattr(sup_mod.DeploymentSupervisor, "_deploy", _noop_deploy)

    async def scenario():
        monkeypatch.setattr(sup_mod.docker_ops, "make_client", lambda: object())
        with app.state.session_factory() as db:
            row = await service.start(
                db, app.state.session_factory, settings, recipe, dep_id
            )
        sup = sup_mod.get(dep_id)
        if sup is not None:
            await asyncio.wait_for(sup.settled.wait(), timeout=5.0)
        return row.status

    assert asyncio.run(scenario()) == DeploymentStatus.PENDING
    assert modes == ["deploy"]


def test_start_resumes_failed_deployment_with_existing_container(make_app, monkeypatch):
    from app.deployments import supervisor as sup_mod

    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    dep_id = _seed_row(
        app, status=DeploymentStatus.FAILED, container_id="c1",
        error_key=errors.RUNTIME_EXIT, error_params='{"exit_code": 1}',
    )
    started: list[str] = []
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(
        service.docker_ops, "start_container", lambda cli, cid: started.append(cid)
    )

    async def _noop_pipeline(self):
        return False

    monkeypatch.setattr(sup_mod.DeploymentSupervisor, "_pipeline", _noop_pipeline)

    async def scenario():
        monkeypatch.setattr(sup_mod.docker_ops, "make_client", lambda: object())
        with app.state.session_factory() as db:
            return await service.start(
                db, app.state.session_factory, Settings(), recipe, dep_id
            )

    row = asyncio.run(scenario())
    assert row.status == DeploymentStatus.CHECKING_HEALTH
    assert row.error_key is None
    assert started == ["c1"]


def test_stop_failure_reverts_to_running(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="c1")
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())

    def _boom(cli, container_id, timeout):
        raise RuntimeError("docker api error")

    monkeypatch.setattr(service.docker_ops, "stop_container", _boom)
    with app.state.session_factory() as db:
        with pytest.raises(service.StopFailedError):
            asyncio.run(service.stop(db, Settings(), dep_id))
        db.expire_all()
        assert db.get(Deployment, dep_id).status == DeploymentStatus.RUNNING


def test_stop_success_marks_stopped(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="c1")
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(
        service.docker_ops, "stop_container", lambda cli, container_id, timeout: None
    )
    with app.state.session_factory() as db:
        row = asyncio.run(service.stop(db, Settings(), dep_id))
    assert row.status == DeploymentStatus.STOPPED


def test_health_phase_sets_started_at(make_app, monkeypatch):
    app = make_app()
    with app.state.session_factory() as db:
        api_key_enc = crypto.encrypt_token(db, "sk")
    dep_id = _seed_row(
        app, status=DeploymentStatus.CHECKING_HEALTH, container_id="c1",
        api_key_encrypted=api_key_enc,
    )
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())

    async def instant_healthy(self):
        return None

    monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", instant_healthy)

    async def smoke_ok(self):
        return {"ok": True, "latency_ms": 1, "ran_at": 0}, None

    monkeypatch.setattr(supervisor.DeploymentSupervisor, "_smoke_test", smoke_ok)

    async def scenario():
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START,
        )
        await sup.settled.wait()

    asyncio.run(scenario())
    with app.state.session_factory() as db:
        row = db.get(Deployment, dep_id)
    assert row.status == DeploymentStatus.RUNNING
    assert row.started_at is not None


def test_wait_healthy_treats_auto_restart_as_startup_failure(monkeypatch):
    counts = iter([0, 1])
    monkeypatch.setattr(
        docker_ops, "container_state", lambda cli, cid: (docker_ops.ContainerState.RUNNING, 1)
    )
    monkeypatch.setattr(docker_ops, "container_restart_count", lambda cli, cid: next(counts))
    monkeypatch.setattr(docker_ops, "container_ip", lambda cli, cid: "")
    sup = supervisor.DeploymentSupervisor(
        "d", None, Settings(), mode=supervisor.SupervisorMode.START,
    )
    sup._cli, sup._container_id, sup._api_key = None, "c1", "sk"
    with pytest.raises(service.ContainerExitedError):
        asyncio.run(sup._wait_healthy())


def test_wait_healthy_tolerates_preexisting_restart_count(monkeypatch):
    monkeypatch.setenv("DEPLOY_HEALTH_POLL_SECONDS", "0")
    states = iter([(docker_ops.ContainerState.RUNNING, 0), (docker_ops.ContainerState.EXITED, 7)])
    monkeypatch.setattr(docker_ops, "container_state", lambda cli, cid: next(states))
    monkeypatch.setattr(docker_ops, "container_restart_count", lambda cli, cid: 2)
    monkeypatch.setattr(docker_ops, "container_ip", lambda cli, cid: "")
    sup = supervisor.DeploymentSupervisor(
        "d", None, Settings(), mode=supervisor.SupervisorMode.START,
    )
    sup._cli, sup._container_id, sup._api_key = None, "c1", "sk"
    with pytest.raises(service.ContainerExitedError) as exc:
        asyncio.run(sup._wait_healthy())
    assert exc.value.exit_code == 7


def test_health_phase_failure_stops_auto_restarting_container(make_app, monkeypatch):
    app = make_app()
    with app.state.session_factory() as db:
        api_key_enc = crypto.encrypt_token(db, "sk")
    dep_id = _seed_row(
        app, status=DeploymentStatus.CHECKING_HEALTH, container_id="c1",
        api_key_encrypted=api_key_enc,
    )
    stopped: list = []
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(docker_ops, "tail_logs", lambda cli, cid, lines, **kwargs: "boom")
    monkeypatch.setattr(
        docker_ops, "stop_container",
        lambda cli, cid, timeout: stopped.append(cid),
    )

    async def crashed(self):
        raise service.ContainerExitedError(1)

    monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", crashed)

    async def scenario():
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START,
        )
        await sup.settled.wait()

    asyncio.run(scenario())
    with app.state.session_factory() as db:
        row = db.get(Deployment, dep_id)
    assert row.status == DeploymentStatus.FAILED
    assert stopped == ["c1"]


def test_stop_clears_started_at(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="c1", started_at=1234)
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(
        service.docker_ops, "stop_container", lambda cli, container_id, timeout: None
    )
    with app.state.session_factory() as db:
        row = asyncio.run(service.stop(db, Settings(), dep_id))
    assert row.status == DeploymentStatus.STOPPED
    assert row.started_at is None


def test_regenerate_clears_started_at(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id=None, started_at=1234)

    async def _noop_deploy(self):
        return False

    monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _noop_deploy)
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.regenerate_api_key(
                db, app.state.session_factory, Settings(), recipe, dep_id
            )
            assert row.status == DeploymentStatus.PENDING
            assert row.started_at is None

    asyncio.run(scenario())


def test_regenerate_on_stopped_stays_stopped(make_app, monkeypatch):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        old_key_enc = crypto.encrypt_token(db, "old-key")
    dep_id = _seed_row(
        app, status=DeploymentStatus.STOPPED, container_id="c1", api_key_encrypted=old_key_enc
    )
    removed: list[str] = []
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(
        service.docker_ops, "stop_and_remove", lambda cli, cid: removed.append(cid)
    )

    async def scenario():
        with app.state.session_factory() as db:
            return await service.regenerate_api_key(
                db, app.state.session_factory, Settings(), recipe, dep_id
            )

    row = asyncio.run(scenario())
    assert row.status == DeploymentStatus.STOPPED
    assert row.container_id is None
    assert row.api_key_encrypted != old_key_enc
    assert removed == ["c1"]
    assert supervisor.get(dep_id) is None


def test_stop_then_start_reuses_same_container(
    make_app, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            first_cid = db.get(Deployment, dep_id).container_id
            stopped = await service.stop(db, settings, dep_id)
            assert stopped.status == DeploymentStatus.STOPPED
        state = docker_client.containers.get(first_cid).attrs["State"]
        assert state["Status"] == docker_ops.ContainerState.EXITED
        with app.state.session_factory() as db:
            started = await service.start(
                db, app.state.session_factory, settings, recipe, dep_id
            )
            assert started.status == DeploymentStatus.CHECKING_HEALTH
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            assert db.get(Deployment, dep_id).container_id == first_cid
        return dep_id

    asyncio.run(scenario())


def test_stop_endpoint_rejects_invalid_state(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_row(app, status=DeploymentStatus.FAILED)
        resp = client.post(f"/api/deployments/{dep_id}/stop")
        assert resp.status_code == 409
        assert resp.json()["detail"] == "deployments.invalid_state"


def test_start_endpoint_not_found(make_app):
    with TestClient(make_app()) as client:
        login(client)
        resp = client.post("/api/deployments/nope/start")
        assert resp.status_code == 404


def test_get_detail_includes_api_key(make_app, tmp_path):
    app = _make_deploy_app_no_docker(make_app, tmp_path)
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        dep_id = resp.json()["id"]
        detail = client.get(f"/api/deployments/{dep_id}")
        assert detail.status_code == 200
        assert isinstance(detail.json()["api_key"], str)
        assert len(detail.json()["api_key"]) > 10


def test_regenerate_rejects_invalid_state(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
        resp = client.post(f"/api/deployments/{dep_id}/regenerate-key")
        assert resp.status_code == 409


def test_regenerate_rebuilds_container_with_new_key(
    make_app, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            before = db.get(Deployment, dep_id)
            old_cid, old_key_enc = before.container_id, before.api_key_encrypted
            regenerated = await service.regenerate_api_key(
                db, app.state.session_factory, settings, recipe, dep_id
            )
            assert regenerated.status == DeploymentStatus.PENDING
            assert regenerated.api_key_encrypted != old_key_enc
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            after = db.get(Deployment, dep_id)
            assert after.container_id != old_cid
        assert docker_client.containers.list(
            all=True, filters={"id": old_cid}
        ) == []
        return True

    assert asyncio.run(scenario())


def test_delete_running_deployment_removes_container_and_row(
    make_app, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            cid = db.get(Deployment, dep_id).container_id
            await service.delete(db, settings, dep_id)
            assert db.get(Deployment, dep_id) is None
        assert docker_client.containers.list(all=True, filters={"id": cid}) == []
        return True

    assert asyncio.run(scenario())


def test_delete_stopped_row_without_container(make_app):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED, container_id=None)
    with app.state.session_factory() as db:
        asyncio.run(service.delete(db, Settings(), dep_id))
        assert db.get(Deployment, dep_id) is None


def test_delete_keeps_row_when_container_removal_fails(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="c1")
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())

    def _boom(cli, container_id):
        raise RuntimeError("docker api error")

    monkeypatch.setattr(service.docker_ops, "remove_container", _boom)
    with app.state.session_factory() as db:
        with pytest.raises(service.DeleteFailedError):
            asyncio.run(service.delete(db, Settings(), dep_id))
        db.expire_all()
        assert db.get(Deployment, dep_id) is not None


def test_delete_endpoint_failure_returns_502(make_app, monkeypatch):
    app = make_app()
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: object())

    def _boom(cli, container_id):
        raise RuntimeError("docker api error")

    monkeypatch.setattr(service.docker_ops, "remove_container", _boom)
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="c1")
        resp = client.delete(f"/api/deployments/{dep_id}")
        assert resp.status_code == 502
        assert resp.json()["detail"] == "deployments.delete_failed"


def test_pump_logs_masks_api_key():
    async def scenario():
        sup = supervisor.DeploymentSupervisor(
            "dep-mask", None, Settings(), mode=supervisor.SupervisorMode.START,
        )
        sup._api_key = "sk-secret-123"
        log_stream = streams.LogStream("cid")
        log_stream._offer((1797788429, "Authorization: Bearer sk-secret-123"))
        log_stream._offer((1797788430, "clean line"))
        log_stream._offer(None)
        queue = streams.register("dep-mask")
        try:
            await sup._pump_logs(log_stream, {"status": DeploymentStatus.CHECKING_HEALTH})
            events = []
            while not queue.empty():
                events.append(queue.get_nowait())
            return events
        finally:
            streams.unregister("dep-mask", queue)

    events = asyncio.run(scenario())
    assert events[0]["log"]["line"] == "Authorization: Bearer ***"
    assert events[1]["log"] == {"ts": 1797788430, "line": "clean line"}


def test_container_logs_endpoint_404_without_container(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_row(app, status=DeploymentStatus.FAILED, container_id=None)
        assert client.get(f"/api/deployments/{dep_id}/container-logs").status_code == 404
        assert client.get("/api/deployments/nope/container-logs").status_code == 404


def test_killed_container_marks_failed_and_clears_started_at(
    make_app, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_terminal(app, dep_id) == DeploymentStatus.RUNNING
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            assert row.started_at is not None
            cid = row.container_id
        docker_client.containers.get(cid).kill()
        deadline = asyncio.get_running_loop().time() + 20
        while asyncio.get_running_loop().time() < deadline:
            state = docker_client.containers.get(cid).attrs["State"]
            if state["Status"] in docker_ops.DEAD_STATES:
                break
            await asyncio.sleep(0.2)
        await reconcile.reconcile(app.state.session_factory, settings)
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
        assert row.status == DeploymentStatus.FAILED
        assert row.error_key == errors.RUNTIME_EXIT
        assert row.started_at is None
        return True

    assert asyncio.run(scenario())
