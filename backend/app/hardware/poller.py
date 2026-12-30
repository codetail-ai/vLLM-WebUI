import asyncio
from collections.abc import AsyncGenerator

from app.config import Settings
from app.hardware.service import HardwareInfo, detect_hardware

_subscribers: set[asyncio.Queue] = set()
_latest: HardwareInfo | None = None


def register() -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue()
    _subscribers.add(queue)
    return queue


def unregister(queue: asyncio.Queue) -> None:
    _subscribers.discard(queue)


def latest() -> HardwareInfo | None:
    return _latest


async def poll_loop(settings: Settings) -> None:
    global _latest
    while True:
        if _subscribers:
            info = await asyncio.to_thread(detect_hardware, settings)
            _latest = info
            for queue in list(_subscribers):
                await queue.put(info)
        await asyncio.sleep(settings.hardware_poll_seconds)


async def subscribe(
    queue: asyncio.Queue, initial: HardwareInfo
) -> AsyncGenerator[str, None]:
    try:
        yield f"data: {initial.model_dump_json()}\n\n"
        while True:
            info: HardwareInfo = await queue.get()
            yield f"data: {info.model_dump_json()}\n\n"
    finally:
        unregister(queue)
