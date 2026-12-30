import asyncio

import httpx
import pytest

from app.config import Settings
from app.db.models import Deployment
from app.deployments.statuses import DeploymentStatus
from app.metrics import collector

METRICS_TEXT = (
    'vllm:generation_tokens_total{model_name="m"} 300\n'
    'vllm:num_requests_running{model_name="m"} 2\n'
)


@pytest.fixture(autouse=True)
def _reset_buffers():
    collector.reset()
    yield
    collector.reset()


def seed(app, dep_id, port, status=DeploymentStatus.RUNNING, container_id="cid"):
    with app.state.session_factory() as db:
        db.add(Deployment(
            id=dep_id, recipe_id="r", variant_name="v", model_path="/m", port=port,
            served_model_name=dep_id, engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted="enc", container_id=container_id, container_name=None,
            image_tag="t", status=status, error_key=None, error_params=None,
            started_at=None, created_at=1, updated_at=1,
        ))
        db.commit()


def run_once(app, handler, now, monkeypatch, ips):
    monkeypatch.setattr(collector, "_resolve_ips", lambda cids: {c: ips.get(c, "") for c in cids})
    settings = Settings()

    async def _go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            await collector.collect_once(app.state.session_factory, settings, http, now)

    asyncio.run(_go())


def ok_handler(request: httpx.Request) -> httpx.Response:
    assert request.url.path == "/metrics"
    assert request.url.port == 8000
    return httpx.Response(200, text=METRICS_TEXT)


def test_scrapes_only_running_deployments(make_app, monkeypatch):
    app = make_app()
    seed(app, "run", 8100, container_id="c-run")
    seed(app, "stop", 8101, status=DeploymentStatus.STOPPED, container_id="c-stop")
    seen = []

    def handler(request):
        seen.append(request.url.host)
        return ok_handler(request)

    run_once(app, handler, 1000.0, monkeypatch, {"c-run": "10.0.0.5", "c-stop": "10.0.0.6"})
    assert seen == ["10.0.0.5"]
    [sample] = collector.service_samples("run")
    assert sample.ts == 1000.0
    assert sample.scrape.values["vllm:generation_tokens_total"] == 300
    assert collector.service_samples("stop") == []


@pytest.mark.parametrize("failure", ["timeout", "http_500", "no_ip"])
def test_failed_scrape_records_gap(make_app, monkeypatch, failure):
    app = make_app()
    seed(app, "run", 8100, container_id="c-run")

    def handler(request):
        if failure == "timeout":
            raise httpx.ReadTimeout("slow", request=request)
        return httpx.Response(500)

    ips = {} if failure == "no_ip" else {"c-run": "10.0.0.5"}
    run_once(app, handler, 1000.0, monkeypatch, ips)
    [sample] = collector.service_samples("run")
    assert sample.scrape is None


def test_gpu_history_sampled_with_mock_gpu(make_app, monkeypatch):
    app = make_app(MOCK_GPU_COUNT="2")
    run_once(app, ok_handler, 1000.0, monkeypatch, {})
    run_once(app, ok_handler, 1015.0, monkeypatch, {})
    assert [s.ts for s in collector.gpu_samples(1)] == [1000.0, 1015.0]
    assert collector.gpu_samples(0)[0].gpu.vram_total_mb == 24576


def test_buffer_keeps_one_hour(make_app, monkeypatch):
    app = make_app()
    seed(app, "run", 8100, container_id="c-run")
    for i in range(300):
        run_once(app, ok_handler, 1000.0 + i * 15, monkeypatch, {"c-run": "10.0.0.5"})
    samples = collector.service_samples("run")
    assert len(samples) == 241
    assert samples[-1].ts - samples[0].ts == 3600


def test_stale_buffers_are_dropped(make_app, monkeypatch):
    app = make_app()
    seed(app, "run", 8100, container_id="c-run")
    run_once(app, ok_handler, 1000.0, monkeypatch, {"c-run": "10.0.0.5"})
    with app.state.session_factory() as db:
        db.get(Deployment, "run").status = DeploymentStatus.STOPPED
        db.commit()
    run_once(app, ok_handler, 2000.0, monkeypatch, {})
    assert len(collector.service_samples("run")) == 1
    run_once(app, ok_handler, 1000.0 + 3601, monkeypatch, {})
    assert collector.service_samples("run") == []
