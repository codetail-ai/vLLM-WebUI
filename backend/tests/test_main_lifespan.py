import asyncio

import pytest
from fastapi.testclient import TestClient

from app.db.base import Base
from app.main import create_app


def test_lifespan_awaits_cancelled_background_tasks(tmp_path, monkeypatch, recwarn):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("LIFECYCLE_ENABLED", "1")
    monkeypatch.setenv("HARDWARE_STREAM_ENABLED", "1")
    monkeypatch.setenv("METRICS_ENABLED", "1")

    cancelled: list[str] = []

    def _make_idle(name: str, started: asyncio.Event):
        async def _idle(*args, **kwargs):
            started.set()
            try:
                while True:
                    await asyncio.sleep(3600)
            except asyncio.CancelledError:
                cancelled.append(name)
                raise

        return _idle

    watch_started = asyncio.Event()
    poll_started = asyncio.Event()
    monkeypatch.setattr("app.deployments.watcher.watch", _make_idle("watch", watch_started))
    monkeypatch.setattr("app.hardware.poller.poll_loop", _make_idle("poll", poll_started))
    metrics_started = asyncio.Event()
    monkeypatch.setattr(
        "app.metrics.collector.collect_loop", _make_idle("metrics", metrics_started)
    )

    async def _done():
        return None

    monkeypatch.setattr("app.deployments.reconcile.reconcile", lambda *a, **k: _done())

    app = create_app()
    Base.metadata.create_all(app.state.engine)

    async def _drive_lifespan() -> list[str]:
        ctx = app.router.lifespan_context(app)
        await ctx.__aenter__()
        await asyncio.wait_for(
            asyncio.gather(
                watch_started.wait(), poll_started.wait(), metrics_started.wait()
            ),
            timeout=5,
        )
        await ctx.__aexit__(None, None, None)
        return list(cancelled)

    result = asyncio.run(_drive_lifespan())

    assert sorted(result) == ["metrics", "poll", "watch"], (
        f"task cancellation did not finish before lifespan shutdown: {result}"
    )

    leaked = [
        w for w in recwarn.list
        if "was never retrieved" in str(w.message)
        or "coroutine" in str(w.message).lower() and "never awaited" in str(w.message).lower()
    ]
    assert leaked == [], f"leftover task warnings: {[str(w.message) for w in leaked]}"


def test_app_startup_resumes_interrupted_downloads(make_app, monkeypatch):
    from app import main

    calls: list = []
    monkeypatch.setattr(
        main.models_service, "resume_interrupted", lambda sf, st: calls.append((sf, st))
    )
    app = make_app()
    with TestClient(app):
        pass
    assert len(calls) == 1
    assert calls[0][0] is app.state.session_factory


@pytest.mark.parametrize("reconciled", [True, False])
def test_startup_tells_the_watcher_whether_it_reconciled(make_app, monkeypatch, reconciled):
    seen: list = []

    async def _reconcile(*args):
        return reconciled

    async def _watch(*args, **kwargs):
        seen.append(kwargs["reconciled"])

    monkeypatch.setattr("app.deployments.reconcile.reconcile", _reconcile)
    monkeypatch.setattr("app.deployments.watcher.watch", _watch)
    app = make_app(LIFECYCLE_ENABLED="1")
    app.state.benchmark_runner.remove_leftovers = _reconcile
    with TestClient(app):
        pass
    assert seen == [reconciled]
