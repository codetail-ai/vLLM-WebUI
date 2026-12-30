import asyncio
import json
import threading
from collections import defaultdict
from collections.abc import AsyncGenerator
from contextlib import suppress

from app.deployments import docker_ops
from app.deployments.statuses import DeploymentStatus

STREAM_TERMINAL_STATUSES = {
    DeploymentStatus.FAILED, DeploymentStatus.STOPPED, DeploymentStatus.DELETED,
}

_subscribers: dict[str, list[asyncio.Queue]] = defaultdict(list)

_all_subscribers: list[asyncio.Queue] = []


def event(
    status: DeploymentStatus,
    error_key: str | None = None,
    error_params: dict | None = None,
    log: dict | None = None,
) -> dict:
    return {"status": status, "error_key": error_key, "error_params": error_params, "log": log}


async def publish(deployment_id: str, evt: dict) -> None:
    for queue in list(_subscribers.get(deployment_id, [])):
        await queue.put(evt)
    if _all_subscribers:
        tagged = {"deployment_id": deployment_id, **evt}
        for queue in list(_all_subscribers):
            await queue.put(tagged)


def register(deployment_id: str) -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue()
    _subscribers[deployment_id].append(queue)
    return queue


def unregister(deployment_id: str, queue: asyncio.Queue) -> None:
    with suppress(ValueError):
        _subscribers[deployment_id].remove(queue)


async def subscribe(
    deployment_id: str, queue: asyncio.Queue, initial: dict
) -> AsyncGenerator[str, None]:
    try:
        yield f"data: {json.dumps(initial)}\n\n"
        if initial.get("status") in STREAM_TERMINAL_STATUSES:
            return
        while True:
            evt = await queue.get()
            yield f"data: {json.dumps(evt)}\n\n"
            if evt.get("status") in STREAM_TERMINAL_STATUSES:
                break
    finally:
        unregister(deployment_id, queue)


def register_all() -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue()
    _all_subscribers.append(queue)
    return queue


def unregister_all(queue: asyncio.Queue) -> None:
    with suppress(ValueError):
        _all_subscribers.remove(queue)


async def subscribe_all(
    queue: asyncio.Queue, initials: list[dict]
) -> AsyncGenerator[str, None]:
    try:
        for initial in initials:
            yield f"data: {json.dumps(initial)}\n\n"
        while True:
            evt = await queue.get()
            yield f"data: {json.dumps(evt)}\n\n"
    finally:
        unregister_all(queue)


LOG_QUEUE_MAXSIZE = 1000


class LogStream:
    def __init__(self, container_id: str) -> None:
        self._container_id = container_id
        self._loop = asyncio.get_running_loop()
        self._queue: asyncio.Queue[tuple[int, str] | None] = asyncio.Queue(
            maxsize=LOG_QUEUE_MAXSIZE
        )
        self._raw = None
        self._thread: threading.Thread | None = None
        self._closed = False

    def start(self) -> None:
        self._thread = threading.Thread(target=self._reader, daemon=True)
        self._thread.start()

    def _reader(self) -> None:
        try:
            cli = docker_ops.make_client()
            self._raw = docker_ops.open_log_stream(cli, self._container_id)
            if self._closed:
                self._raw.close()
                return
            for entry in docker_ops.iter_log_entries(self._raw):
                self._loop.call_soon_threadsafe(self._offer, entry)
        except Exception:  # noqa: BLE001
            pass
        finally:
            self._loop.call_soon_threadsafe(self._offer, None)

    def _offer(self, entry: tuple[int, str] | None) -> None:
        try:
            self._queue.put_nowait(entry)
        except asyncio.QueueFull:
            with suppress(asyncio.QueueEmpty):
                self._queue.get_nowait()
            with suppress(asyncio.QueueFull):
                self._queue.put_nowait(entry)

    async def lines(self) -> AsyncGenerator[tuple[int, str], None]:
        while (entry := await self._queue.get()) is not None:
            yield entry

    def close(self) -> None:
        self._closed = True
        raw = self._raw
        if raw is not None:
            with suppress(Exception):  # noqa: BLE001
                raw.close()

    async def aclose(self) -> None:
        self.close()
        if self._thread is not None:
            await asyncio.to_thread(self._thread.join, 5.0)


async def stream_container_logs(container_id: str, secret: str) -> AsyncGenerator[str, None]:
    stream = LogStream(container_id)
    stream.start()
    try:
        async for ts, line in stream.lines():
            payload = {"ts": ts, "line": line.replace(secret, "***")}
            yield f"data: {json.dumps(payload)}\n\n"
    finally:
        stream.close()
        with suppress(asyncio.CancelledError):
            await stream.aclose()
