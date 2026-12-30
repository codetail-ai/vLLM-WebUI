import asyncio

import pytest

from app.config import Settings
from app.hardware import poller
from app.hardware.service import detect_hardware


@pytest.fixture(autouse=True)
def _clean_poller():
    yield
    poller._subscribers.clear()
    poller._latest = None


def _settings() -> Settings:
    return Settings(mock_gpu=True, hardware_poll_seconds=0.01)


def test_poll_loop_reads_only_with_subscribers(monkeypatch):
    calls = []
    info = detect_hardware(_settings())

    def fake_detect(settings):
        calls.append(1)
        return info

    monkeypatch.setattr(poller, "detect_hardware", fake_detect)

    async def scenario():
        task = asyncio.create_task(poller.poll_loop(_settings()))
        await asyncio.sleep(0.05)
        assert calls == []
        queue = poller.register()
        received = await asyncio.wait_for(queue.get(), timeout=2)
        assert received.status == "ok"
        assert calls
        assert poller.latest() is info
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(scenario())


def test_subscribe_yields_initial_then_ticks_and_cleans_up():
    async def scenario():
        info = detect_hardware(_settings())
        queue = poller.register()
        gen = poller.subscribe(queue, info)
        first = await gen.__anext__()
        assert first.startswith("data: ")
        assert '"status":"ok"' in first
        await queue.put(info)
        second = await gen.__anext__()
        assert second.startswith("data: ")
        await gen.aclose()
        assert queue not in poller._subscribers

    asyncio.run(scenario())
