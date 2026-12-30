import math
import time

import pytest
from conftest import login

from app.db.models import Deployment
from app.deployments.statuses import DeploymentStatus
from app.hardware.service import GpuInfo
from app.metrics import collector
from app.metrics.collector import GpuSample
from app.metrics.derive import Sample
from app.metrics.prometheus import Scrape

TTFT = "vllm:time_to_first_token_seconds"


@pytest.fixture(autouse=True)
def _reset_buffers():
    collector.reset()
    yield
    collector.reset()


def seed(app, dep_id, port, status=DeploymentStatus.RUNNING):
    with app.state.session_factory() as db:
        db.add(Deployment(
            id=dep_id, recipe_id="r", variant_name="v", model_path="/m", port=port,
            served_model_name=dep_id, engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted="enc", container_id="cid", container_name=None,
            image_tag="t", status=status, error_key=None, error_params=None,
            started_at=None, created_at=1, updated_at=1,
        ))
        db.commit()


def scrape(gen, ttft_sum, ttft_count, kv=0.5):
    return Scrape(
        values={
            "vllm:generation_tokens_total": gen,
            "vllm:prompt_tokens_total": gen / 2,
            "vllm:request_success_total": ttft_count,
            "vllm:num_requests_waiting": 1.0,
            "vllm:num_requests_running": 2.0,
            "vllm:kv_cache_usage_perc": kv,
            f"{TTFT}_sum": ttft_sum,
            f"{TTFT}_count": ttft_count,
        },
        buckets={TTFT: {0.5: ttft_count, math.inf: ttft_count}},
    )


def push(dep_id, samples):
    for sample in samples:
        collector._services.setdefault(dep_id, collector.deque()).append(sample)


@pytest.mark.parametrize("path", [
    "/api/metrics/services",
    "/api/deployments/x/metrics",
    "/api/hardware/gpus/0/history",
])
def test_requires_auth(client, path):
    assert client.get(path).status_code == 401


def test_services_current_values_and_summary(make_app):
    from fastapi.testclient import TestClient

    app = make_app()
    seed(app, "a", 8100)
    seed(app, "b", 8101)
    seed(app, "c", 8102, status=DeploymentStatus.STOPPED)
    now = time.time()
    push("a", [Sample(now - 15, scrape(0, 0.0, 0)), Sample(now, scrape(300, 2.0, 10))])
    push("b", [Sample(now - 15, scrape(0, 0.0, 0)), Sample(now, scrape(150, 4.0, 10))])
    push("c", [Sample(now - 15, scrape(0, 0.0, 0)), Sample(now, scrape(999, 9.0, 9))])
    with TestClient(app) as client:
        login(client)
        body = client.get("/api/metrics/services").json()
    by_id = {s["deployment_id"]: s for s in body["services"]}
    assert set(by_id) == {"a", "b"}
    a = by_id["a"]
    assert a["output_tps"] == pytest.approx(20.0)
    assert a["input_tps"] == pytest.approx(10.0)
    assert a["rps"] == pytest.approx(10 / 15)
    assert a["waiting"] == 1.0
    assert a["running"] == 2.0
    assert a["kv_cache_pct"] == pytest.approx(50.0)
    assert a["ttft_p95_ms"] == pytest.approx(475.0)
    assert a["sampled_at"] == int(now)
    assert body["summary"]["output_tps"] == pytest.approx(30.0)
    assert body["summary"]["ttft_avg_ms"] == pytest.approx(300.0)


def test_services_without_samples_are_null(client, make_app):
    login(client)
    seed(client.app, "a", 8100)
    body = client.get("/api/metrics/services").json()
    [svc] = body["services"]
    assert svc["output_tps"] is None
    assert svc["sampled_at"] is None
    assert body["summary"] == {"output_tps": None, "ttft_avg_ms": None}


def test_services_vram_used_and_allocated(client, monkeypatch):
    from app.hardware import processes

    login(client)
    seed(client.app, "a", 8100)
    monkeypatch.setattr(processes, "gpu_process_memory", lambda s: {0: {42: 15360}})
    monkeypatch.setattr(
        processes, "_container_pids_and_args",
        lambda cid: ({42}, ["--gpu-memory-utilization", "0.75"]),
    )
    [svc] = client.get("/api/metrics/services").json()["services"]
    assert svc["vram_used_gb"] == 15.0
    assert svc["vram_allocated_gb"] == 18.0


def test_services_vram_unknown_is_null(client, monkeypatch):
    from app.hardware import processes

    login(client)
    seed(client.app, "a", 8100)

    def unreachable(cid):
        raise RuntimeError("no container")

    monkeypatch.setattr(processes, "_container_pids_and_args", unreachable)
    [svc] = client.get("/api/metrics/services").json()["services"]
    assert svc["vram_used_gb"] is None
    assert svc["vram_allocated_gb"] is None


def test_deployment_metrics_series_range(client):
    login(client)
    seed(client.app, "a", 8100)
    now = time.time()
    push("a", [
        Sample(now - 1800, scrape(0, 0.0, 0)),
        Sample(now - 30, scrape(0, 0.0, 0)),
        Sample(now - 15, None),
        Sample(now, scrape(300, 2.0, 10)),
    ])
    body = client.get("/api/deployments/a/metrics?range=15m").json()
    assert body["timestamps"] == [int(now - 30), int(now - 15), int(now)]
    assert body["series"]["output_tps"] == [None, None, None]
    assert body["series"]["kv_cache_pct"][1] is None
    assert body["series"]["kv_cache_pct"][2] == pytest.approx(50.0)
    assert len(client.get("/api/deployments/a/metrics?range=1h").json()["timestamps"]) == 4
    assert len(client.get("/api/deployments/a/metrics").json()["timestamps"]) == 3


def test_deployment_metrics_unknown_deployment_404(client):
    login(client)
    resp = client.get("/api/deployments/nope/metrics")
    assert resp.status_code == 404
    assert resp.json()["detail"] == "deployments.not_found"


def test_invalid_range_400(client):
    login(client)
    seed(client.app, "a", 8100)
    assert client.get("/api/deployments/a/metrics?range=2d").status_code == 400
    assert client.get("/api/hardware/gpus/0/history?range=2d").status_code == 400


def test_gpu_history(client):
    login(client)
    now = time.time()
    gpu = GpuInfo(
        index=0, name="g", vram_total_mb=24576, vram_used_mb=1000,
        utilization_pct=50, temperature_c=60, power_w=200.0, power_limit_w=450.0,
    )
    for sample in (GpuSample(now - 4000, gpu), GpuSample(now - 15, None), GpuSample(now, gpu)):
        collector._gpus.setdefault(0, collector.deque()).append(sample)
    body = client.get("/api/hardware/gpus/0/history?range=1h").json()
    assert body["timestamps"] == [int(now - 15), int(now)]
    assert body["series"] == {
        "utilization_pct": [None, 50],
        "vram_used_mb": [None, 1000],
        "vram_total_mb": [None, 24576],
        "temperature_c": [None, 60],
        "power_w": [None, 200.0],
    }


def test_gpu_history_unknown_index_is_empty(client):
    login(client)
    body = client.get("/api/hardware/gpus/7/history").json()
    assert body["timestamps"] == []
    assert all(col == [] for col in body["series"].values())
