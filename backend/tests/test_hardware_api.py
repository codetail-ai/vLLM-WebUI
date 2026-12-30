import contextlib
import json
import threading
import time

import httpx
import uvicorn
from conftest import login
from fastapi.testclient import TestClient


@contextlib.contextmanager
def _live_server(app):
    config = uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}") as client:
            yield client
    finally:
        server.should_exit = True
        thread.join(timeout=5)


def test_hardware_requires_auth(client):
    assert client.get("/api/hardware").status_code == 401


def test_hardware_mock_default(client):
    login(client)
    resp = client.get("/api/hardware")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["total_vram_gb"] == 24.0
    assert data["driver_version"] == "mock"
    assert data["error_key"] is None
    assert data["gpus"] == [
        {
            "index": 0, "name": "NVIDIA GeForce RTX 4090",
            "vram_total_mb": 24576, "vram_used_mb": 0,
            "utilization_pct": 35, "temperature_c": 45,
            "uuid": None, "power_w": None, "power_limit_w": None,
        }
    ]


def test_hardware_multi_gpu_config(make_app):
    app = make_app(
        MOCK_GPU_COUNT="2", MOCK_GPU_VRAM_GB="80", MOCK_GPU_NAME="NVIDIA H100 80GB HBM3"
    )
    with TestClient(app) as client:
        login(client)
        data = client.get("/api/hardware").json()
    assert len(data["gpus"]) == 2
    assert data["total_vram_gb"] == 160.0


def test_hardware_stream_requires_auth(client):
    assert client.get("/api/hardware/stream").status_code == 401


def test_hardware_stream_first_push_and_ticks(make_app):
    app = make_app(
        HARDWARE_STREAM_ENABLED="1", HARDWARE_POLL_SECONDS="0.05",
        MOCK_GPU_UTILIZATION_PCT="42", MOCK_GPU_VRAM_USED_GB="3.5",
    )
    with _live_server(app) as client:
        login(client)
        events = []
        with client.stream("GET", "/api/hardware/stream") as stream:
            for line in stream.iter_lines():
                if line.startswith("data: "):
                    events.append(json.loads(line[len("data: "):]))
                    if len(events) == 2:
                        break
    assert events[0]["status"] == "ok"
    assert events[0]["gpus"][0]["utilization_pct"] == 42
    assert events[0]["gpus"][0]["vram_used_mb"] == int(3.5 * 1024)
    assert events[1]["status"] == "ok"


def test_hardware_stream_disabled_still_serves_snapshot(make_app):
    app = make_app()
    with _live_server(app) as client:
        login(client)
        with client.stream("GET", "/api/hardware/stream") as stream:
            first = next(line for line in stream.iter_lines() if line.startswith("data: "))
    assert '"status":"ok"' in first


def test_hardware_stream_unregisters_queue_when_initial_snapshot_fails(make_app, monkeypatch):
    from app.hardware import poller, router

    def broken(settings):
        raise RuntimeError("nvml unavailable")

    monkeypatch.setattr(poller, "latest", lambda: None)
    monkeypatch.setattr(router, "detect_hardware", broken)
    app = make_app()
    with TestClient(app, raise_server_exceptions=False) as client:
        login(client)
        before = set(poller._subscribers)
        resp = client.get("/api/hardware/stream")
    assert resp.status_code == 500
    assert set(poller._subscribers) == before
