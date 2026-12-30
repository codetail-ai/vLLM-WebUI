import asyncio
import time
import uuid
from contextlib import suppress

from app.config import Settings
from app.db.models import Deployment
from app.deployments import watcher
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


def _docker29_die_event(dep_id: str, container_id: str = "cid-1", exit_code: str = "0") -> dict:
    return {
        "Type": "container",
        "Action": "die",
        "Actor": {"ID": container_id, "Attributes": {
            "managed-by": "vllm-webui", "deployment-id": dep_id, "exitCode": exit_code,
        }},
    }


def test_handle_die_routes_to_supervisor(make_app, monkeypatch):
    from app.deployments import supervisor

    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING)
    received: list = []

    class FakeSup:
        def send(self, cmd):
            received.append(cmd)

    monkeypatch.setattr(supervisor, "get", lambda d: FakeSup() if d == dep_id else None)
    asyncio.run(watcher._handle_die(_docker29_die_event(dep_id, exit_code="137")))
    assert len(received) == 1
    assert isinstance(received[0], supervisor.DieEvent)
    assert (received[0].container_id, received[0].exit_code) == ("cid-1", 137)


def test_handle_die_without_supervisor_is_ignored(make_app):
    from app.deployments import streams

    make_app()
    dep_id = "gone"
    queue = streams.register(dep_id)
    try:
        asyncio.run(watcher._handle_die(_docker29_die_event(dep_id)))
        assert queue.empty()
    finally:
        streams.unregister(dep_id, queue)


def test_watch_first_connection_passes_since(make_app, monkeypatch):
    app = make_app()
    seen_since: list = []

    monkeypatch.setattr(watcher.docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(watcher, "RECONNECT_DELAY_SECONDS", 0.01)

    async def _noop_reconcile(*args, **kwargs):
        pass

    monkeypatch.setattr(watcher.reconcile, "reconcile", _noop_reconcile)

    def _fake_iter(cli, settings, since=None):
        seen_since.append(since)
        raise RuntimeError("stop after connect")

    monkeypatch.setattr(watcher.docker_ops, "iter_die_events", _fake_iter)

    async def scenario():
        task = asyncio.create_task(
            watcher.watch(app.state.session_factory, Settings(), since=456.0)
        )
        deadline = asyncio.get_running_loop().time() + 2.0
        while len(seen_since) < 2 and asyncio.get_running_loop().time() < deadline:
            await asyncio.sleep(0.01)
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

    asyncio.run(scenario())
    assert seen_since[0] == 456.0
    assert seen_since[1] > 456.0


async def _record_watch(app, monkeypatch, make_client, **kwargs) -> list:
    calls: list = []
    monkeypatch.setattr(watcher.docker_ops, "make_client", make_client)
    monkeypatch.setattr(watcher, "RECONNECT_DELAY_SECONDS", 0.01)

    async def _reconcile(*args):
        calls.append(("reconcile", time.time()))
        return True

    async def _consume(cli, settings, since=None):
        calls.append(("events", since))
        await asyncio.sleep(3600)

    monkeypatch.setattr(watcher.reconcile, "reconcile", _reconcile)
    monkeypatch.setattr(watcher, "_consume_events", _consume)
    task = asyncio.create_task(
        watcher.watch(app.state.session_factory, Settings(), since=456.0, **kwargs)
    )
    for _ in range(200):
        await asyncio.sleep(0.01)
        if calls and calls[-1][0] == "events":
            break
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    return calls


def test_watch_reconciles_once_docker_comes_up_after_a_missed_startup(make_app, monkeypatch):
    attempts: list = []

    def _make_client():
        attempts.append(1)
        if len(attempts) < 3:
            raise RuntimeError("docker down")
        return object()

    calls = asyncio.run(_record_watch(make_app(), monkeypatch, _make_client, reconciled=False))
    assert [name for name, _ in calls] == ["reconcile", "events"]


def test_watch_replays_exits_that_happen_while_it_reconciles(make_app, monkeypatch):
    before = time.time()
    calls = asyncio.run(_record_watch(make_app(), monkeypatch, object, reconciled=False))
    reconciled_at, since = calls[0][1], calls[1][1]
    assert before <= since <= reconciled_at


def test_watch_reconciles_when_only_the_startup_reconcile_missed_docker(make_app, monkeypatch):
    calls = asyncio.run(_record_watch(make_app(), monkeypatch, object, reconciled=False))
    assert [name for name, _ in calls] == ["reconcile", "events"]


def test_watch_does_not_repeat_a_successful_startup_reconcile(make_app, monkeypatch):
    calls = asyncio.run(_record_watch(make_app(), monkeypatch, object, reconciled=True))
    assert calls == [("events", 456.0)]


def test_reconcile_reports_whether_docker_was_reachable(make_app, monkeypatch):
    app = make_app()

    def _down():
        raise RuntimeError("docker down")

    monkeypatch.setattr(watcher.docker_ops, "make_client", _down)
    assert asyncio.run(
        watcher.reconcile.reconcile(app.state.session_factory, Settings())
    ) is False
    monkeypatch.setattr(watcher.docker_ops, "make_client", object)
    monkeypatch.setattr(watcher.docker_ops, "list_managed_containers", lambda cli, s: [])
    assert asyncio.run(
        watcher.reconcile.reconcile(app.state.session_factory, Settings())
    ) is True
