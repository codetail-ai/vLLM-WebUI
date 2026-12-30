import asyncio
import threading
from contextlib import suppress

from app.deployments import docker_ops, streams
from app.deployments.statuses import DeploymentStatus


def test_subscribe_terminal_initial_ends_immediately():
    async def scenario():
        initial = {
            "status": DeploymentStatus.FAILED,
            "error_key": None, "error_params": None, "log": None,
        }
        queue = streams.register("nope")
        lines = [line async for line in streams.subscribe("nope", queue, initial)]
        return lines

    lines = asyncio.run(scenario())
    assert len(lines) == 1
    assert '"failed"' in lines[0]


def test_subscribe_registered_before_snapshot_does_not_lose_terminal_event():
    async def scenario():
        deployment_id = "dep-race"
        queue = streams.register(deployment_id)
        await streams.publish(
            deployment_id,
            {"status": DeploymentStatus.RUNNING,
             "error_key": None, "error_params": None, "log": None},
        )
        await streams.publish(
            deployment_id,
            {"status": DeploymentStatus.STOPPED,
             "error_key": None, "error_params": None, "log": None},
        )
        initial = {
            "status": DeploymentStatus.CHECKING_HEALTH,
            "error_key": None, "error_params": None, "log": None,
        }
        return [line async for line in streams.subscribe(deployment_id, queue, initial)]

    lines = asyncio.run(asyncio.wait_for(scenario(), timeout=2))
    assert len(lines) == 3
    assert '"checking_health"' in lines[0]
    assert '"running"' in lines[1]
    assert '"stopped"' in lines[2]


def test_subscribe_stays_open_after_running_until_terminal():
    async def scenario():
        dep_id = "e2"
        queue = streams.register(dep_id)
        initial = streams.event(DeploymentStatus.RUNNING)
        gen = streams.subscribe(dep_id, queue, initial)
        first = await anext(gen)
        assert '"running"' in first
        event_failed = streams.event(
            DeploymentStatus.FAILED, "deployments.error.runtime_exit", {"exit_code": 137}
        )
        await streams.publish(dep_id, event_failed)
        second = await asyncio.wait_for(anext(gen), timeout=2.0)
        assert '"failed"' in second
        with suppress(StopAsyncIteration):
            await anext(gen)
        assert streams._subscribers.get(dep_id, []) == []

    asyncio.run(scenario())


def test_publish_fans_out_tagged_copy_to_all_subscribers():
    async def scenario():
        queue = streams.register_all()
        try:
            await streams.publish("dep-a", streams.event(DeploymentStatus.RUNNING))
            evt = queue.get_nowait()
            assert evt["deployment_id"] == "dep-a"
            assert evt["status"] == DeploymentStatus.RUNNING
        finally:
            streams.unregister_all(queue)

    asyncio.run(scenario())


def test_subscribe_all_replays_initials_and_stays_open_across_terminal_events():
    async def scenario():
        queue = streams.register_all()
        initials = [
            {"deployment_id": "a", "status": DeploymentStatus.RUNNING, "error_key": None,
             "error_params": None, "log": None},
        ]
        gen = streams.subscribe_all(queue, initials)
        first = await anext(gen)
        assert '"a"' in first and '"running"' in first
        await streams.publish("a", streams.event(DeploymentStatus.FAILED, "x", {}))
        second = await asyncio.wait_for(anext(gen), timeout=2.0)
        assert '"failed"' in second
        await gen.aclose()
        assert queue not in streams._all_subscribers

    asyncio.run(scenario())


class FakeStream:
    def __init__(self, chunks: list[bytes]):
        self._chunks = list(chunks)
        self._closed = threading.Event()

    def __iter__(self):
        yield from self._chunks
        self._closed.wait(5.0)
        raise StopIteration

    def close(self):
        self._closed.set()


def _patch_fake_stream(monkeypatch, fake: FakeStream):
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(docker_ops, "open_log_stream", lambda cli, cid: fake)


def test_logstream_close_unblocks_and_joins_reader(monkeypatch):
    fake = FakeStream([b"2026-12-20T17:40:29Z hello\n"])
    _patch_fake_stream(monkeypatch, fake)

    async def scenario():
        stream = streams.LogStream("cid")
        stream.start()
        first = await asyncio.wait_for(anext(stream.lines()), timeout=2.0)
        await asyncio.wait_for(stream.aclose(), timeout=5.0)
        assert not stream._thread.is_alive()
        return first

    assert asyncio.run(scenario()) == (1797788429, "hello")


def test_logstream_close_before_open_still_terminates(monkeypatch):
    fake = FakeStream([])
    opened = threading.Event()
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())

    def _open(cli, cid):
        opened.wait(2.0)
        return fake

    monkeypatch.setattr(docker_ops, "open_log_stream", _open)

    async def scenario():
        stream = streams.LogStream("cid")
        stream.start()
        stream.close()
        opened.set()
        await asyncio.wait_for(stream.aclose(), timeout=5.0)
        assert not stream._thread.is_alive()

    asyncio.run(scenario())


def test_logstream_bounded_queue_drops_oldest():
    async def scenario():
        stream = streams.LogStream("cid")
        for i in range(streams.LOG_QUEUE_MAXSIZE + 5):
            stream._offer((i, f"line-{i}"))
        stream._offer(None)
        got = [line async for _, line in stream.lines()]
        assert len(got) == streams.LOG_QUEUE_MAXSIZE - 1
        assert got[-1] == f"line-{streams.LOG_QUEUE_MAXSIZE + 4}"
        assert "line-0" not in got

    asyncio.run(scenario())


def test_stream_container_logs_masks_and_ends(monkeypatch):
    fake = FakeStream([b"2026-12-20T17:40:29Z key=sk-abc ok\n"])
    fake._closed.set()
    _patch_fake_stream(monkeypatch, fake)

    async def scenario():
        return [chunk async for chunk in streams.stream_container_logs("cid", "sk-abc")]

    chunks = asyncio.run(scenario())
    assert len(chunks) == 1
    assert "***" in chunks[0] and "sk-abc" not in chunks[0]
    assert '"ts": 1797788429' in chunks[0]
