import asyncio
import json
import threading
import time
import uuid
from contextlib import suppress
from datetime import UTC, datetime
from types import SimpleNamespace

import docker
import httpx
import pytest

from app.config import Settings
from app.db.models import Deployment
from app.deployments import docker_ops, errors, service, streams, supervisor
from app.deployments.statuses import DeploymentStatus


def _seed_row(app, **overrides) -> str:
    now = int(time.time())
    fields = dict(
        id=uuid.uuid4().hex, recipe_id="qwen/qwen3.5-4b", variant_name="default",
        model_path="/m", port=8100, served_model_name="x", engine_overrides=None,
        gpu_indices="[0]", api_key_encrypted="enc", container_id="cid-1",
        container_name=None, image_tag="t", status=DeploymentStatus.RUNNING,
        error_key=None, error_params=None, started_at=None, created_at=now, updated_at=now,
    )
    fields.update(overrides)
    with app.state.session_factory() as db:
        db.add(Deployment(**fields))
        db.commit()
    return fields["id"]


def _row(app, dep_id: str) -> Deployment | None:
    with app.state.session_factory() as db:
        return db.get(Deployment, dep_id)


def _patch_docker(
    monkeypatch, *, oom=False, state=(docker_ops.ContainerState.EXITED, 1),
    restarts=0, restarts_after=None,
    stopped=None,
):
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(docker_ops, "container_oom_killed", lambda cli, cid: oom)
    calls = {"n": 0}

    def _state(cli, cid):
        calls["n"] += 1
        return (docker_ops.ContainerState.RUNNING, None) if calls["n"] == 1 else state

    monkeypatch.setattr(docker_ops, "try_container_state", _state)
    restart_calls = {"n": 0}

    def _restart_count(cli, cid):
        restart_calls["n"] += 1
        if restart_calls["n"] == 1 or restarts_after is None:
            return restarts
        return restarts_after

    monkeypatch.setattr(docker_ops, "container_restart_count", _restart_count)
    monkeypatch.setattr(
        docker_ops, "stop_container",
        lambda cli, cid, timeout=30: (stopped if stopped is not None else []).append(cid),
    )
    monkeypatch.setattr(supervisor, "AUTO_RESTART_PROBE_SECONDS", 0.0)
    monkeypatch.setattr(supervisor.crypto, "decrypt_token", lambda db, enc: "sk-test")


async def _spawn_running(app, dep_id):
    sup = supervisor.spawn(
        dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.TAKEOVER
    )
    await asyncio.wait_for(sup.settled.wait(), timeout=5.0)
    return sup


async def _wait_task_done(sup, timeout=5.0):
    await asyncio.wait_for(asyncio.shield(sup.task), timeout=timeout)


def test_die_running_oom_marks_failed_oom(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, oom=True)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health",
            lambda self: _async_true(),
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 137))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.RUNTIME_OOM)


async def _async_true():
    return True


def test_die_running_external_kill_137_marks_runtime_exit(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, oom=False)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 137))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert row.status == DeploymentStatus.FAILED
    assert row.error_key == errors.RUNTIME_EXIT
    assert json.loads(row.error_params) == {"exit_code": 137}


def test_die_running_exit_zero_marks_stopped_and_clears_started_at(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, started_at=1234)

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 0))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.started_at) == (DeploymentStatus.STOPPED, None)


def test_die_running_auto_restarted_stays_running(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, started_at=1234)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RESTARTING, None), restarts=1)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 1))
        await asyncio.sleep(0.1)
        assert supervisor.get(dep_id) is sup
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.started_at) == (DeploymentStatus.RUNNING, 1234)


def test_die_running_tolerates_preexisting_restart_count(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, started_at=1234)

    async def scenario():
        _patch_docker(
            monkeypatch, state=(docker_ops.ContainerState.RESTARTING, None),
            restarts=supervisor.MAX_AUTO_RESTARTS + 1,
            restarts_after=supervisor.MAX_AUTO_RESTARTS + 2,
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 1))
        await asyncio.sleep(0.1)
        assert supervisor.get(dep_id) is sup
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.started_at) == (DeploymentStatus.RUNNING, 1234)


def test_die_running_restart_loop_stops_container_and_fails(make_app, monkeypatch):
    app = make_app()
    stopped: list = []
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(
            monkeypatch, state=(docker_ops.ContainerState.RESTARTING, None),
            restarts=0, restarts_after=supervisor.MAX_AUTO_RESTARTS + 1,
            stopped=stopped,
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 3))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.RUNTIME_EXIT)
    assert json.loads(row.error_params) == {"exit_code": 3}
    assert stopped == ["cid-1"]


def test_die_running_failed_clears_started_at(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, started_at=1234)

    async def scenario():
        _patch_docker(monkeypatch, oom=False)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 137))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.started_at) == (DeploymentStatus.FAILED, None)


def test_die_from_stale_container_is_ignored(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="cid-new")

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-old", 1))
        await asyncio.sleep(0.1)
        assert supervisor.get(dep_id) is sup
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    assert _row(app, dep_id).status == DeploymentStatus.RUNNING


def test_stop_command_stops_and_exits(make_app, monkeypatch):
    app = make_app()
    stopped: list = []
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None), stopped=stopped)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        cmd = supervisor.Stop()
        sup.send(cmd)
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.started_at) == (DeploymentStatus.STOPPED, None)
    assert stopped == ["cid-1"]
    assert supervisor.get(dep_id) is None


def test_stop_command_failure_reverts_to_running(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))

        def _boom(cli, cid, timeout=30):
            raise RuntimeError("daemon down")

        monkeypatch.setattr(docker_ops, "stop_container", _boom)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        cmd = supervisor.Stop()
        sup.send(cmd)
        try:
            await asyncio.wait_for(cmd.future, timeout=5.0)
            raise AssertionError("expected StopFailedError")
        except service.StopFailedError:
            pass
        assert supervisor.get(dep_id) is sup
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    assert _row(app, dep_id).status == DeploymentStatus.RUNNING


def test_stop_clears_stale_error_from_previous_round(make_app, monkeypatch):
    app = make_app()
    stopped: list = []
    dep_id = _seed_row(
        app, status=DeploymentStatus.RUNNING, error_key=errors.RUNTIME_OOM, error_params='{"x": 1}',
    )

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None), stopped=stopped)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        cmd = supervisor.Stop()
        sup.send(cmd)
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key, row.error_params) == (DeploymentStatus.STOPPED, None, None)


def test_takeover_running_backfill_clears_stale_error(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(
        app, status=DeploymentStatus.RUNNING, started_at=None,
        error_key=errors.RUNTIME_EXIT, error_params='{"exit_code": 2}',
    )

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(
            docker_ops, "container_started_at",
            lambda cli, cid: "2026-08-09T00:00:00.000000000Z",
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key, row.error_params) == (DeploymentStatus.RUNNING, None, None)
    assert row.started_at is not None


def test_entering_running_records_last_good_overrides(make_app, monkeypatch):
    app = make_app()
    overrides = '{"params": {"max_model_len": 4096}, "extra_args": []}'
    dep_id = _seed_row(
        app, status=DeploymentStatus.STOPPED, engine_overrides=overrides,
        last_good_overrides='{"params": {}, "extra_args": []}',
    )

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(
            docker_ops, "container_started_at",
            lambda cli, cid: "2026-08-09T00:00:00.000000000Z",
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert row.status == DeploymentStatus.RUNNING
    assert row.last_good_overrides == overrides


def test_entering_running_without_overrides_records_empty_set(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED, engine_overrides=None)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(
            docker_ops, "container_started_at",
            lambda cli, cid: "2026-08-09T00:00:00.000000000Z",
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    assert json.loads(_row(app, dep_id).last_good_overrides) == {"params": {}, "extra_args": []}


def test_failing_keeps_last_good_overrides(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(
        app, status=DeploymentStatus.RUNNING,
        engine_overrides='{"params": {"max_model_len": 99999}, "extra_args": []}',
        last_good_overrides="good",
    )

    async def scenario():
        _patch_docker(monkeypatch, oom=True)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 137))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.last_good_overrides) == (DeploymentStatus.FAILED, "good")


def test_fail_keeps_its_own_error_fields(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, oom=True)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 137))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.RUNTIME_OOM)


def test_die_queued_during_stopping_is_never_classified(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)
    handled: list[str] = []
    gate = threading.Event()

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        real_handle_die = supervisor.DeploymentSupervisor._handle_die

        async def _spy(self, evt):
            handled.append(self._status)
            return await real_handle_die(self, evt)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_handle_die", _spy)
        monkeypatch.setattr(
            docker_ops, "stop_container", lambda cli, cid, timeout=30: gate.wait(5.0)
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        cmd = supervisor.Stop()
        sup.send(cmd)
        for _ in range(500):
            if _row(app, dep_id).status == DeploymentStatus.STOPPING:
                break
            await asyncio.sleep(0.01)
        else:
            raise AssertionError("did not enter stopping")
        sup.send(supervisor.DieEvent("cid-1", 137))
        gate.set()
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    assert _row(app, dep_id).status == DeploymentStatus.STOPPED
    assert handled == []


def test_delete_command_removes_row_and_publishes_deleted(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        removed: list = []
        monkeypatch.setattr(
            docker_ops, "remove_container", lambda cli, cid: removed.append(cid)
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        queue = streams.register(dep_id)
        cmd = supervisor.Delete()
        sup.send(cmd)
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)
        evt = queue.get_nowait()
        streams.unregister(dep_id, queue)
        assert removed == ["cid-1"]
        assert evt["status"] == DeploymentStatus.DELETED

    asyncio.run(scenario())
    assert _row(app, dep_id) is None


def test_regenerate_command_swaps_key_and_redeploys(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)
    recipe = next(r for r in app.state.recipe_snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    variant = recipe.variants[0]

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(docker_ops, "stop_and_remove", lambda cli, cid: None)
        monkeypatch.setattr(
            supervisor.crypto, "encrypt_token", lambda db, tok: f"enc:{tok}"
        )
        redeployed = asyncio.Event()

        async def _fake_deploy(self):
            redeployed.set()
            return False

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _fake_deploy)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        cmd = supervisor.Regenerate(recipe, variant)
        sup.send(cmd)
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await asyncio.wait_for(redeployed.wait(), timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert row.api_key_encrypted.startswith("enc:")
    assert row.container_id is None


def test_cancel_during_pipeline_aborts_and_cleans_container(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id=None)

    async def scenario():
        _patch_docker(monkeypatch)
        removed: list = []
        monkeypatch.setattr(
            docker_ops, "stop_and_remove", lambda cli, cid: removed.append(cid)
        )
        started = asyncio.Event()

        async def _slow_deploy(self):
            self._container_id = "cid-mid"
            started.set()
            await asyncio.sleep(30)
            return True

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _slow_deploy)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        await asyncio.wait_for(started.wait(), timeout=5.0)
        cmd = supervisor.Cancel()
        sup.send(cmd)
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)
        assert removed == ["cid-mid"]

    asyncio.run(scenario())
    assert _row(app, dep_id).status == DeploymentStatus.STOPPED


@pytest.mark.parametrize("command,error", [
    (supervisor.Cancel, service.StopFailedError), (supervisor.Delete, service.DeleteFailedError),
])
def test_abort_reports_a_failed_container_removal_by_command(
    make_app, monkeypatch, command, error
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)

    def _fail_remove(cli, cid):
        raise RuntimeError("docker down")

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(docker_ops, "stop_and_remove", _fail_remove)
        started = asyncio.Event()

        async def _slow_deploy(self):
            self._container_id = "cid-1"
            started.set()
            await asyncio.sleep(30)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _slow_deploy)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        await asyncio.wait_for(started.wait(), timeout=5.0)
        cmd = command()
        sup.send(cmd)
        with pytest.raises(error):
            await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    assert _row(app, dep_id).container_id == "cid-1"


@pytest.mark.parametrize("command", [supervisor.Cancel, supervisor.Delete])
def test_abort_while_creating_container_removes_it(make_app, monkeypatch, command):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id=None)
    creating, release = threading.Event(), threading.Event()
    removed: list = []

    def _slow_create(*args, **kwargs):
        creating.set()
        release.wait(5)
        return "cid-late"

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(docker_ops, "image_exists", lambda cli, tag: True)
        monkeypatch.setattr(docker_ops, "create_container", _slow_create)
        monkeypatch.setattr(
            docker_ops, "stop_and_remove", lambda cli, cid: removed.append(cid)
        )
        monkeypatch.setattr(service, "build_command", lambda *args, **kwargs: [])
        monkeypatch.setattr(service, "build_environment", lambda *args: {})
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        assert await asyncio.to_thread(creating.wait, 5)
        cmd = command()
        sup.send(cmd)
        await asyncio.sleep(0.05)
        release.set()
        await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    assert removed == ["cid-late"]
    row = _row(app, dep_id)
    if command is supervisor.Delete:
        assert row is None
    else:
        assert (row.status, row.container_id) == (DeploymentStatus.STOPPED, None)


def test_abort_while_creating_keeps_container_id_when_removal_fails(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id=None)
    creating, release = threading.Event(), threading.Event()

    def _slow_create(*args, **kwargs):
        creating.set()
        release.wait(5)
        return "cid-late"

    def _fail_remove(cli, cid):
        raise RuntimeError("docker down")

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(docker_ops, "image_exists", lambda cli, tag: True)
        monkeypatch.setattr(docker_ops, "create_container", _slow_create)
        monkeypatch.setattr(docker_ops, "stop_and_remove", _fail_remove)
        monkeypatch.setattr(service, "build_command", lambda *args, **kwargs: [])
        monkeypatch.setattr(service, "build_environment", lambda *args: {})
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        assert await asyncio.to_thread(creating.wait, 5)
        cmd = supervisor.Cancel()
        sup.send(cmd)
        await asyncio.sleep(0.05)
        release.set()
        with pytest.raises(service.StopFailedError, match="docker down"):
            await asyncio.wait_for(cmd.future, timeout=5.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    assert _row(app, dep_id).container_id == "cid-late"


def test_shutdown_while_creating_leaves_container_for_reconcile(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id=None)
    creating, release = threading.Event(), threading.Event()

    def _slow_create(*args, **kwargs):
        creating.set()
        release.wait(5)
        return "cid-late"

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(docker_ops, "image_exists", lambda cli, tag: True)
        monkeypatch.setattr(docker_ops, "create_container", _slow_create)
        monkeypatch.setattr(service, "build_command", lambda *args, **kwargs: [])
        monkeypatch.setattr(service, "build_environment", lambda *args: {})
        supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        assert await asyncio.to_thread(creating.wait, 5)
        stopping = asyncio.create_task(supervisor.shutdown())
        await asyncio.sleep(0.05)
        release.set()
        await asyncio.wait_for(stopping, timeout=5.0)

    asyncio.run(scenario())
    assert _row(app, dep_id).container_id is None


def test_stop_during_pipeline_rejected_invalid_state(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id=None)

    async def scenario():
        _patch_docker(monkeypatch)
        started = asyncio.Event()

        async def _slow_deploy(self):
            self._status = DeploymentStatus.PULLING_IMAGE
            started.set()
            await asyncio.sleep(30)
            return True

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _slow_deploy)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        await asyncio.wait_for(started.wait(), timeout=5.0)
        cmd = supervisor.Stop()
        sup.send(cmd)
        try:
            await asyncio.wait_for(cmd.future, timeout=5.0)
            raise AssertionError("expected InvalidStateError")
        except service.InvalidStateError:
            pass
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())


def test_die_during_pipeline_is_ignored(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id="cid-1")

    async def scenario():
        _patch_docker(monkeypatch)
        started = asyncio.Event()

        async def _slow_deploy(self):
            self._status = DeploymentStatus.PULLING_IMAGE
            started.set()
            await asyncio.sleep(30)
            return True

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _slow_deploy)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        await asyncio.wait_for(started.wait(), timeout=5.0)
        sup.send(supervisor.DieEvent("cid-1", 1))
        await asyncio.sleep(0.1)
        assert supervisor.get(dep_id) is sup
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    assert _row(app, dep_id).status == DeploymentStatus.PULLING_IMAGE


def test_task_cancel_during_pipeline_with_pending_command_not_leaked(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.PULLING_IMAGE, container_id=None)

    async def scenario():
        _patch_docker(monkeypatch)
        started = asyncio.Event()

        async def _slow_deploy(self):
            self._status = DeploymentStatus.PULLING_IMAGE
            started.set()
            await asyncio.sleep(30)
            return True

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _slow_deploy)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.DEPLOY
        )
        await asyncio.wait_for(started.wait(), timeout=5.0)
        cmd = supervisor.Stop()
        sup.send(cmd)
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task
        try:
            await asyncio.wait_for(cmd.future, timeout=2.0)
            raise AssertionError("expected SupervisorGone")
        except supervisor.SupervisorGone:
            pass

    asyncio.run(scenario())


def test_health_timeout_fails_with_dedicated_key(make_app, monkeypatch):
    app = make_app(DEPLOY_HEALTH_TIMEOUT_SECONDS="1")
    stopped: list = []
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None), stopped=stopped)
        monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: iter([]))

        async def _hang(self):
            await asyncio.sleep(60)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", _hang)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START
        )
        await _wait_task_done(sup, timeout=10.0)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.HEALTH_TIMEOUT)
    assert json.loads(row.error_params) == {
        "timeout_seconds": 1, "timeout_minutes": 1, "stalled": False,
    }
    assert stopped == ["cid-1"]


def test_health_timeout_without_recent_logs_is_stalled(make_app, monkeypatch):
    app = make_app(DEPLOY_HEALTH_TIMEOUT_SECONDS="1")
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: iter([]))
        monkeypatch.setattr(supervisor, "HEALTH_STALL_SECONDS", 0)

        async def _hang(self):
            await asyncio.sleep(60)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", _hang)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START
        )
        await _wait_task_done(sup, timeout=10.0)

    asyncio.run(scenario())
    assert json.loads(_row(app, dep_id).error_params)["stalled"] is True


def test_health_poll_access_log_does_not_count_as_progress():
    sup = supervisor.DeploymentSupervisor(
        "d", None, Settings(), mode=supervisor.SupervisorMode.START,
    )
    sup._api_key = "sk"

    class _Stream:
        async def lines(self):
            yield 0, 'INFO:     172.17.0.1:5 - "GET /health HTTP/1.1" 200 OK'
            yield 0, 'INFO:     172.17.0.1:5 - "GET /v1/models HTTP/1.1" 401'

    state = {"status": DeploymentStatus.CHECKING_HEALTH, "last_log_at": 0.0}
    asyncio.run(sup._pump_logs(_Stream(), state))
    assert state["last_log_at"] == 0.0


def test_startup_timeout_uses_per_deployment_override(make_app):
    app = make_app(DEPLOY_HEALTH_TIMEOUT_SECONDS="600")
    with_override = _seed_row(
        app, engine_overrides=json.dumps(
            {"params": {}, "extra_args": [], "startup_timeout_minutes": 90}
        ),
    )
    without = _seed_row(app)

    def _timeout(dep_id):
        return supervisor.DeploymentSupervisor(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START,
        )._startup_timeout_seconds()

    assert _timeout(with_override) == 90 * 60
    assert _timeout(without) == 600


def test_startup_timeout_falls_back_to_settings_table_value(make_app):
    from app.db.models import Setting
    from app.parameters.service import effective_settings

    app = make_app(DEPLOY_HEALTH_TIMEOUT_SECONDS="600")
    dep_id = _seed_row(app)
    with app.state.session_factory() as db:
        db.add(Setting(key="deploy_health_timeout_seconds", value="900"))
        db.commit()
        settings = effective_settings(db, Settings())
    sup = supervisor.DeploymentSupervisor(
        dep_id, app.state.session_factory, settings, mode=supervisor.SupervisorMode.START,
    )
    assert sup._startup_timeout_seconds() == 900


def test_health_timeout_reports_per_deployment_timeout(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(
        app, status=DeploymentStatus.CHECKING_HEALTH,
        engine_overrides=json.dumps({"params": {}, "extra_args": [], "startup_timeout_minutes": 2}),
    )
    timeouts: list = []
    real_wait_for = asyncio.wait_for

    async def _fast_wait_for(aw, timeout):
        timeouts.append(timeout)
        return await real_wait_for(aw, timeout=0.05)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: iter([]))

        async def _hang(self):
            await asyncio.sleep(60)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", _hang)
        monkeypatch.setattr(supervisor.asyncio, "wait_for", _fast_wait_for)
        try:
            sup = supervisor.spawn(
                dep_id, app.state.session_factory, Settings(),
                mode=supervisor.SupervisorMode.START,
            )
            await asyncio.wait({sup.task}, timeout=10.0)
        finally:
            monkeypatch.setattr(supervisor.asyncio, "wait_for", real_wait_for)

    asyncio.run(scenario())
    assert timeouts == [120]
    params = json.loads(_row(app, dep_id).error_params)
    assert (params["timeout_seconds"], params["timeout_minutes"]) == (120, 2)


def _crash_in_health(app, dep_id, monkeypatch, tail, stopped=None):
    async def scenario():
        _patch_docker(
            monkeypatch, state=(docker_ops.ContainerState.RUNNING, None), stopped=stopped
        )
        monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: iter([]))
        monkeypatch.setattr(docker_ops, "tail_logs", tail)

        async def crashed(self):
            raise service.ContainerExitedError(1)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", crashed)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START
        )
        await _wait_task_done(sup)

    asyncio.run(scenario())


def test_failure_saves_stripped_masked_log_tail(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    requested: list = []

    def _tail(cli, cid, lines, **kwargs):
        requested.append(lines)
        return "\x1b[1;31mERROR\x1b[0m key=sk-test boom\n"

    _crash_in_health(app, dep_id, monkeypatch, _tail)
    row = _row(app, dep_id)
    assert row.status == DeploymentStatus.FAILED
    assert row.failure_log == "ERROR key=*** boom\n"
    assert row.failed_at is not None
    assert supervisor.FAILURE_LOG_LINES in requested


def test_failure_log_and_error_come_from_the_crash_not_the_automatic_restart(
    make_app, monkeypatch
):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    stopped: list = []

    def _tail(cli, cid, lines, skip_restarted_run=False):
        if stopped or not skip_restarted_run:
            return "loading weights again\n"
        return "error: unrecognized arguments: --bogus\n"

    _crash_in_health(app, dep_id, monkeypatch, _tail, stopped=stopped)
    row = _row(app, dep_id)
    assert stopped == ["cid-1"]
    assert row.failure_log == "error: unrecognized arguments: --bogus\n"
    assert row.error_key == errors.UNKNOWN_ARGUMENT


def test_restart_loop_failure_log_leaves_out_the_restarted_run(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(
            monkeypatch, state=(docker_ops.ContainerState.RUNNING, None),
            restarts=0, restarts_after=supervisor.MAX_AUTO_RESTARTS + 1,
        )
        monkeypatch.setattr(
            docker_ops, "tail_logs",
            lambda cli, cid, lines, skip_restarted_run=False: (
                "segfault" if skip_restarted_run else "loading weights again"
            ),
        )
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 139))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    assert _row(app, dep_id).failure_log == "segfault"


def test_failure_log_is_none_when_logs_unavailable(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)

    def _boom(cli, cid, lines, **kwargs):
        if lines == supervisor.FAILURE_LOG_LINES:
            raise RuntimeError("container gone")
        return "boom"

    _crash_in_health(app, dep_id, monkeypatch, _boom)
    row = _row(app, dep_id)
    assert row.status == DeploymentStatus.FAILED
    assert row.failure_log is None


def test_failure_log_survives_leaving_failed(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    _crash_in_health(app, dep_id, monkeypatch, lambda cli, cid, lines, **kwargs: "last failure\n")
    failed = _row(app, dep_id)
    assert failed.status == DeploymentStatus.FAILED
    assert failed.failure_log == "last failure\n"
    failed_at = failed.failed_at
    assert failed_at is not None

    recipe = next(r for r in app.state.recipe_snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    check = SimpleNamespace(
        model_ready=True, ok=True, port=8100, image_tag="t", gpu_indices=[0],
        error_key=None, error_params=None,
    )
    monkeypatch.setattr(service, "precheck", lambda *a, **k: check)
    monkeypatch.setattr(service, "find_model_path", lambda *a, **k: "/m")
    monkeypatch.setattr(supervisor, "spawn", lambda *a, **k: None)
    monkeypatch.setattr(service.docker_ops, "make_client", lambda: None)
    monkeypatch.setattr(service.docker_ops, "stop_and_remove", lambda cli, cid: None)

    async def scenario():
        with app.state.session_factory() as db:
            await service.retry(db, app.state.session_factory, Settings(), recipe, dep_id)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert row.status == DeploymentStatus.PENDING
    assert (row.failure_log, row.failed_at) == ("last failure\n", failed_at)


def test_runtime_die_saves_failure_log(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(docker_ops, "tail_logs", lambda cli, cid, lines, **kwargs: "segfault")
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        sup.send(supervisor.DieEvent("cid-1", 139))
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.failure_log) == (DeploymentStatus.FAILED, "segfault")


def _run_health_with_smoke(app, dep_id, monkeypatch, handler, stopped=None):
    seen: list = []
    real_client = httpx.AsyncClient

    def _handler(request):
        seen.append(request)
        return handler(request)

    transport = httpx.MockTransport(_handler)

    async def scenario():
        _patch_docker(
            monkeypatch, state=(docker_ops.ContainerState.RUNNING, None), stopped=stopped
        )
        monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: iter([]))
        monkeypatch.setattr(docker_ops, "container_ip", lambda cli, cid: "10.0.0.2")
        monkeypatch.setattr(
            supervisor.httpx, "AsyncClient",
            lambda **kw: real_client(transport=transport, **kw),
        )

        async def instant(self):
            return None

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", instant)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.START
        )
        await asyncio.wait_for(sup.settled.wait(), timeout=5.0)
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())
    return seen


def _chat(message: dict):
    return lambda request: httpx.Response(
        200, json={"choices": [{"message": message, "finish_reason": "stop"}]}
    )


def test_smoke_pass_marks_running_and_records_result(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH, served_model_name="qwen")
    seen = _run_health_with_smoke(
        app, dep_id, monkeypatch, _chat({"role": "assistant", "content": "Hello"})
    )
    row = _row(app, dep_id)
    assert row.status == DeploymentStatus.RUNNING
    smoke = json.loads(row.smoke_result)
    assert smoke["ok"] is True
    assert isinstance(smoke["latency_ms"], int) and isinstance(smoke["ran_at"], int)
    (request,) = seen
    assert str(request.url) == "http://10.0.0.2:8000/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer sk-test"
    body = json.loads(request.content)
    assert body["model"] == "qwen"
    assert body["max_tokens"] == supervisor.SMOKE_MAX_TOKENS


def test_smoke_reasoning_only_answer_counts_as_pass(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    _run_health_with_smoke(
        app, dep_id, monkeypatch,
        _chat({"role": "assistant", "content": None, "reasoning_content": "Let me think"}),
    )
    assert _row(app, dep_id).status == DeploymentStatus.RUNNING


def test_smoke_http_error_fails_with_status_and_truncated_body(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    stopped: list = []
    _run_health_with_smoke(
        app, dep_id, monkeypatch,
        lambda request: httpx.Response(500, text="x" * 2000), stopped=stopped,
    )
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.SMOKE_FAILED)
    params = json.loads(row.error_params)
    assert params["status_code"] == 500
    assert params["body"] == "x" * supervisor.SMOKE_BODY_LIMIT + "…"
    assert json.loads(row.smoke_result)["ok"] is False
    assert stopped == ["cid-1"]


def test_smoke_empty_message_fails(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    _run_health_with_smoke(
        app, dep_id, monkeypatch, _chat({"role": "assistant", "content": ""})
    )
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.SMOKE_FAILED)
    assert json.loads(row.error_params)["status_code"] == 200


def test_smoke_connection_error_fails_without_status(make_app, monkeypatch):
    def _refuse(request):
        raise httpx.ConnectError("connection refused")

    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    _run_health_with_smoke(app, dep_id, monkeypatch, _refuse)
    row = _row(app, dep_id)
    assert row.error_key == errors.SMOKE_FAILED
    assert json.loads(row.error_params) == {"body": "connection refused"}


def test_takeover_midstate_settles_before_health_convergence(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: iter([]))

        async def _hang(self):
            await asyncio.sleep(60)

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_wait_healthy", _hang)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.TAKEOVER
        )
        await asyncio.wait_for(sup.settled.wait(), timeout=2.0)
        assert not sup.task.done()
        sup.task.cancel()
        with suppress(asyncio.CancelledError):
            await sup.task

    asyncio.run(scenario())


def test_handler_crash_resolves_inflight_future_and_exits(make_app, monkeypatch, recwarn):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)

        def _boom(cli, cid):
            raise RuntimeError("daemon down")

        monkeypatch.setattr(docker_ops, "try_container_state", _boom)
        cmd = supervisor.Reprobe()
        sup.send(cmd)
        try:
            await asyncio.wait_for(cmd.future, timeout=5.0)
            raise AssertionError("expected RuntimeError")
        except RuntimeError:
            pass
        await _wait_task_done(sup)
        assert supervisor.get(dep_id) is None

    asyncio.run(scenario())
    assert not [w for w in recwarn if "was never retrieved" in str(w.message)]


def test_drained_command_gets_supervisor_gone(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        die = supervisor.DieEvent("cid-1", 3)
        late = supervisor.Stop()
        sup.send(die)
        sup.send(late)
        await _wait_task_done(sup)
        try:
            await asyncio.wait_for(late.future, timeout=2.0)
            raise AssertionError("expected SupervisorGone")
        except supervisor.SupervisorGone:
            pass
        assert supervisor.get(dep_id) is None

    asyncio.run(scenario())


def test_spawn_overwrite_identity_guarded_pop(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.FAILED)

    async def scenario():
        _patch_docker(monkeypatch)

        async def _noop_deploy(self):
            return False

        monkeypatch.setattr(supervisor.DeploymentSupervisor, "_deploy", _noop_deploy)
        settings = Settings()
        old = supervisor.DeploymentSupervisor(
            dep_id, app.state.session_factory, settings, mode=supervisor.SupervisorMode.DEPLOY
        )
        new = supervisor.spawn(
            dep_id, app.state.session_factory, settings, mode=supervisor.SupervisorMode.DEPLOY
        )
        old._close()
        assert supervisor.get(dep_id) is new
        await _wait_task_done(new)

    asyncio.run(scenario())


def test_concurrent_spawn_cancels_predecessor(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        old = await _spawn_running(app, dep_id)
        new = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(), mode=supervisor.SupervisorMode.TAKEOVER
        )
        await asyncio.wait_for(new.settled.wait(), timeout=5.0)
        assert supervisor.get(dep_id) is new
        await asyncio.wait_for(asyncio.wait({old.task}), timeout=5.0)
        assert old.task.done()
        new.task.cancel()
        with suppress(asyncio.CancelledError):
            await new.task

    asyncio.run(scenario())
    assert _row(app, dep_id).status == DeploymentStatus.RUNNING


def test_shutdown_cancels_all_supervisors_without_noise(make_app, monkeypatch, recwarn):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        await _spawn_running(app, dep_id)
        await supervisor.shutdown()
        assert supervisor.get(dep_id) is None

    asyncio.run(scenario())
    assert not [w for w in recwarn if "was never retrieved" in str(w.message)]


def test_concurrent_ops_no_race(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)

    async def scenario():
        _patch_docker(monkeypatch, state=(docker_ops.ContainerState.RUNNING, None))
        monkeypatch.setattr(docker_ops, "remove_container", lambda cli, cid: None)
        monkeypatch.setattr(docker_ops, "stop_and_remove", lambda cli, cid: None)
        monkeypatch.setattr(
            supervisor.DeploymentSupervisor, "_probe_health", lambda self: _async_true()
        )
        sup = await _spawn_running(app, dep_id)
        cmds = [supervisor.Stop(), supervisor.Delete(), supervisor.Reprobe()]
        for cmd in cmds:
            sup.send(cmd)
        sup.send(supervisor.DieEvent("cid-1", 1))
        results = await asyncio.gather(
            *(cmd.future for cmd in cmds), return_exceptions=True
        )
        assert all(
            r is None or isinstance(r, (service.InvalidStateError, supervisor.SupervisorGone))
            for r in results
        )
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert row is None or row.status in {DeploymentStatus.STOPPED, DeploymentStatus.FAILED}


def test_no_thread_leak_after_repeated_log_streams(make_app, monkeypatch):
    import threading as _threading

    from app.deployments import streams as streams_mod

    fake_chunks = [b"line\n"]

    def _open(cli, cid):
        import tests.test_deployments_streams as ts

        return ts.FakeStream(list(fake_chunks))

    monkeypatch.setattr(docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(docker_ops, "open_log_stream", _open)

    async def scenario():
        for _ in range(20):
            gen = streams_mod.stream_container_logs("cid", "sk")
            await anext(gen)
            await gen.aclose()

    before = _threading.active_count()
    asyncio.run(scenario())
    assert _threading.active_count() <= before + 1


@pytest.mark.parametrize(("used_gb", "fitted"), [("8", 0.62), ("0", None)])
def test_deploy_fits_gpu_memory_utilization_to_free_vram_and_records_it(
    make_app, monkeypatch, used_gb, fitted
):
    app = make_app(MOCK_GPU_VRAM_USED_GB=used_gb)
    dep_id = _seed_row(app, status=DeploymentStatus.PENDING, container_id=None)
    with app.state.session_factory() as db:
        db.get(Deployment, dep_id).fitted_gpu_memory_utilization = 0.11
        db.commit()
    recipe = next(r for r in app.state.recipe_snapshot.recipes if r.id == "qwen/qwen3.5-4b")
    captured: dict = {}

    def _create(cli, settings, **kwargs):
        captured["command"] = kwargs["command"]
        return "cid-new"

    def _start(cli, container_id):
        raise RuntimeError("stop here")

    async def scenario():
        _patch_docker(monkeypatch)
        monkeypatch.setattr(docker_ops, "image_exists", lambda cli, tag: True)
        monkeypatch.setattr(docker_ops, "create_container", _create)
        monkeypatch.setattr(docker_ops, "start_container", _start)
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, Settings(),
            mode=supervisor.SupervisorMode.DEPLOY, recipe=recipe, variant=recipe.variants[0],
        )
        await _wait_task_done(sup)

    asyncio.run(scenario())
    command = captured["command"]
    if fitted is None:
        assert "--gpu-memory-utilization" not in command
    else:
        assert command[command.index("--gpu-memory-utilization") + 1] == str(fitted)
    with app.state.session_factory() as db:
        assert db.get(Deployment, dep_id).fitted_gpu_memory_utilization == fitted


class _Recovery:
    def __init__(self, app, monkeypatch, *, timeout="30"):
        self.app = app
        self.monkeypatch = monkeypatch
        self.healthy = False
        self.state = (docker_ops.ContainerState.RUNNING, None)
        self.restarts = 0
        self.oom = False
        self.stopped: list = []
        self.removed: list = []
        self.settings = Settings(
            deploy_health_poll_seconds=0.02, deploy_health_timeout_seconds=timeout
        )

    def patch(self):
        patch = self.monkeypatch.setattr
        _patch_docker(self.monkeypatch, stopped=self.stopped)
        patch(docker_ops, "try_container_state", lambda cli, cid: self.state)
        patch(docker_ops, "container_state", self._container_state)
        patch(docker_ops, "container_restart_count", lambda cli, cid: self.restarts)
        patch(docker_ops, "container_oom_killed", lambda cli, cid: self.oom)
        patch(docker_ops, "container_ip", lambda cli, cid: "10.0.0.2")
        patch(docker_ops, "container_started_at", lambda cli, cid: "2026-01-02T03:04:05Z")
        patch(docker_ops, "tail_logs", lambda cli, cid, lines, **kwargs: "log tail")
        patch(docker_ops, "stop_and_remove", lambda cli, cid: self.removed.append(cid))
        patch(docker_ops, "remove_container", lambda cli, cid: self.removed.append(cid))
        patch(docker_ops, "open_log_stream", lambda cli, cid: iter([]))

        def _handler(request):
            assert request.method == "GET"
            return httpx.Response(200 if self.healthy else 503)

        real_client = httpx.AsyncClient
        patch(
            supervisor.httpx, "AsyncClient",
            lambda **kw: real_client(transport=httpx.MockTransport(_handler), **kw),
        )

    def _container_state(self, cli, cid):
        if self.state is None:
            raise docker.errors.NotFound("gone")
        return self.state

    async def enter(self, dep_id, via):
        self.healthy = via == "reprobe"
        sup = supervisor.spawn(
            dep_id, self.app.state.session_factory, self.settings,
            mode=supervisor.SupervisorMode.TAKEOVER,
        )
        await asyncio.wait_for(sup.settled.wait(), timeout=2.0)
        if via == "reprobe":
            self.healthy = False
            cmd = supervisor.Reprobe()
            sup.send(cmd)
            await asyncio.wait_for(cmd.future, timeout=2.0)
        await self.until(dep_id, DeploymentStatus.CHECKING_HEALTH)
        return sup

    async def until(self, dep_id, status):
        for _ in range(200):
            if _row(self.app, dep_id).status == status:
                return
            await asyncio.sleep(0.02)
        raise AssertionError(f"never reached {status}: {_row(self.app, dep_id).status}")


_RECOVERY_ENTRIES = pytest.mark.parametrize("via", ["takeover", "reprobe"])


def _recovering_row(app, **overrides):
    return _seed_row(
        app, status=DeploymentStatus.RUNNING, started_at=1234, smoke_result='{"ok": true}',
        **overrides,
    )


@_RECOVERY_ENTRIES
def test_loading_container_is_waited_for_and_returns_to_running(make_app, monkeypatch, via):
    app = make_app()
    dep_id = _recovering_row(app)
    recovery = _Recovery(app, monkeypatch)
    recovery.patch()

    async def scenario():
        sup = await recovery.enter(dep_id, via)
        await asyncio.sleep(0.1)
        assert _row(app, dep_id).status == DeploymentStatus.CHECKING_HEALTH
        recovery.healthy = True
        await recovery.until(dep_id, DeploymentStatus.RUNNING)
        cmd = supervisor.Stop()
        sup.send(cmd)
        row = _row(app, dep_id)
        await asyncio.wait_for(cmd.future, timeout=2.0)
        return row

    row = asyncio.run(scenario())
    assert row.started_at == int(datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC).timestamp())
    assert row.smoke_result == '{"ok": true}'
    assert (row.error_key, row.container_id) == (None, "cid-1")
    assert recovery.stopped == ["cid-1"]


@_RECOVERY_ENTRIES
def test_container_that_never_recovers_fails_unresponsive_at_the_startup_timeout(
    make_app, monkeypatch, via
):
    app = make_app()
    dep_id = _recovering_row(app)
    recovery = _Recovery(app, monkeypatch, timeout="1")
    recovery.patch()

    async def scenario():
        started = time.monotonic()
        sup = await recovery.enter(dep_id, via)
        assert recovery.stopped == []
        await _wait_task_done(sup)
        return time.monotonic() - started

    assert asyncio.run(scenario()) >= 1
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.RUNTIME_EXIT)
    assert json.loads(row.error_params) == {"unresponsive": True}
    assert row.started_at is None
    assert recovery.stopped == ["cid-1"]


@_RECOVERY_ENTRIES
@pytest.mark.parametrize(
    ("state", "oom", "expected"),
    [
        (
            (docker_ops.ContainerState.EXITED, 1), False,
            (DeploymentStatus.FAILED, errors.RUNTIME_EXIT, {"exit_code": 1}),
        ),
        (
            (docker_ops.ContainerState.EXITED, 137), True,
            (DeploymentStatus.FAILED, errors.RUNTIME_OOM, {}),
        ),
        ((docker_ops.ContainerState.EXITED, 0), False, (DeploymentStatus.STOPPED, None, None)),
        (None, False, (DeploymentStatus.FAILED, errors.RUNTIME_EXIT, {"missing": True})),
    ],
    ids=["crash", "oom", "external_stop", "removed"],
)
def test_container_dying_while_waiting_is_classified_as_dead(
    make_app, monkeypatch, via, state, oom, expected
):
    app = make_app()
    dep_id = _recovering_row(app)
    recovery = _Recovery(app, monkeypatch)
    recovery.patch()

    async def scenario():
        sup = await recovery.enter(dep_id, via)
        recovery.state, recovery.oom = state, oom
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    params = json.loads(row.error_params) if row.error_params else None
    assert (row.status, row.error_key, params) == expected
    assert row.started_at is None


def test_container_restarting_while_waiting_fails_with_the_log_diagnosis(make_app, monkeypatch):
    app = make_app()
    dep_id = _recovering_row(app)
    recovery = _Recovery(app, monkeypatch)
    recovery.patch()
    monkeypatch.setattr(
        docker_ops, "tail_logs", lambda cli, cid, lines, **kwargs: "torch: CUDA out of memory"
    )

    async def scenario():
        sup = await recovery.enter(dep_id, "takeover")
        await asyncio.sleep(0.1)
        recovery.restarts = 1
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.VRAM_INSUFFICIENT)
    assert recovery.stopped == ["cid-1"]


@_RECOVERY_ENTRIES
@pytest.mark.parametrize("command", [supervisor.Cancel, supervisor.Delete])
def test_waiting_for_recovery_can_be_canceled_or_deleted(make_app, monkeypatch, via, command):
    app = make_app()
    dep_id = _recovering_row(app)
    recovery = _Recovery(app, monkeypatch)
    recovery.patch()

    async def scenario():
        sup = await recovery.enter(dep_id, via)
        cmd = command()
        sup.send(cmd)
        await asyncio.wait_for(cmd.future, timeout=2.0)
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    if command is supervisor.Delete:
        assert row is None
    else:
        assert (row.status, row.container_id) == (DeploymentStatus.STOPPED, None)
    assert recovery.removed == ["cid-1"]


@_RECOVERY_ENTRIES
def test_waiting_for_one_deployment_does_not_block_reconcile_of_the_next(
    make_app, monkeypatch, via
):
    from app.deployments import reconcile

    app = make_app()
    first, second = _recovering_row(app), _recovering_row(app, port=8101)
    recovery = _Recovery(app, monkeypatch)
    recovery.patch()
    monkeypatch.setattr(docker_ops, "list_managed_containers", lambda cli, s: [])

    async def scenario():
        recovery.healthy = via == "reprobe"
        if via == "reprobe":
            await reconcile.reconcile(app.state.session_factory, recovery.settings)
            assert _row(app, second).status == DeploymentStatus.RUNNING
            recovery.healthy = False
        await asyncio.wait_for(
            reconcile.reconcile(app.state.session_factory, recovery.settings), timeout=2.0
        )
        for dep_id in (first, second):
            await recovery.until(dep_id, DeploymentStatus.CHECKING_HEALTH)
        await supervisor.shutdown()

    asyncio.run(scenario())


def test_container_removed_during_first_health_check_fails(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.CHECKING_HEALTH)
    recovery = _Recovery(app, monkeypatch)
    recovery.patch()

    async def scenario():
        sup = supervisor.spawn(
            dep_id, app.state.session_factory, recovery.settings,
            mode=supervisor.SupervisorMode.START,
        )
        await asyncio.sleep(0.1)
        recovery.state = None
        await _wait_task_done(sup)

    asyncio.run(scenario())
    row = _row(app, dep_id)
    assert (row.status, row.error_key) == (DeploymentStatus.FAILED, errors.CONTAINER_EXITED)
