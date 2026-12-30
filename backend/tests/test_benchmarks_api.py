import asyncio
import json
import time

import docker
import pytest
from conftest import FIXTURES_DIR, login
from fastapi.testclient import TestClient

from app.benchmarks import guidellm, service
from app.benchmarks.runner import RunnerError, TargetInfo
from app.config import Settings
from app.db.models import BenchmarkCell, BenchmarkRun, Deployment
from app.deployments.statuses import DeploymentStatus
from app.models import crypto

RAW = (FIXTURES_DIR / "guidellm-v0.8.1.json").read_text(encoding="utf-8")
API_KEY = "sk-benchmark-secret"
ARGS = ["--model", "/models/qwen", "--served-model-name", "qwen", f"--api-key={API_KEY}"]


class FakeRunner:
    def __init__(self) -> None:
        self.info: TargetInfo | None = TargetInfo(ip="10.0.0.5", args=list(ARGS), started_at="t0")
        self.jobs = []
        self.block = False
        self.error: str | None = None
        self.raw = RAW
        self.cancelled = 0
        self.leftovers_removed = 0

    async def inspect(self, container_id):
        return self.info

    async def run_level(self, job):
        self.jobs.append(job)
        try:
            if self.block:
                await asyncio.sleep(3600)
            if self.error:
                raise RunnerError(self.error)
            return self.raw
        except asyncio.CancelledError:
            self.cancelled += 1
            raise

    async def remove_leftovers(self):
        self.leftovers_removed += 1


@pytest.fixture(autouse=True)
def _fast_watch(monkeypatch):
    monkeypatch.setattr(service, "WATCH_INTERVAL_SECONDS", 0.05)
    yield
    service._active = None


@pytest.fixture
def runner():
    return FakeRunner()


@pytest.fixture
def app(make_app, runner):
    app = make_app()
    app.state.benchmark_runner = runner
    return app


@pytest.fixture
def client(app):
    with TestClient(app) as c:
        login(c)
        yield c


def seed_deployment(app, dep_id="dep1", status=DeploymentStatus.RUNNING, **fields):
    with app.state.session_factory() as db:
        row = dict(
            id=dep_id, recipe_id="qwen/qwen3.5-4b", variant_name="default",
            model_path="/data/models/qwen", port=8100, served_model_name="qwen",
            engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted=crypto.encrypt_token(db, API_KEY), container_id="cid1",
            container_name="qwen", image_tag="vllm/vllm-openai:v0.25.0", status=status,
            error_key=None, error_params=None, started_at=100, created_at=1, updated_at=1,
        )
        row.update(fields)
        db.add(Deployment(**row))
        db.commit()


def wait_status(client, run_id, statuses=("completed", "failed", "canceled"), timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body = client.get(f"/api/benchmarks/{run_id}").json()
        if body["status"] in statuses:
            return body
        time.sleep(0.02)
    raise AssertionError(f"run stayed {body['status']}")


def start(client, **body):
    return client.post("/api/benchmarks", json={"deployment_id": "dep1", **body})


def test_completed_run_stores_cells_per_level(client, app, runner):
    seed_deployment(app)
    resp = start(client, concurrency_levels=[1, 2], seconds_per_level=10)
    assert resp.status_code == 201
    run = wait_status(client, resp.json()["id"])
    assert run["status"] == "completed"
    assert run["scenario"] == "chat"
    assert (run["prompt_tokens"], run["output_tokens"]) == (512, 256)
    assert [c["concurrency"] for c in run["cells"]] == [1, 2]
    assert run["cells"][0]["completed"] == 50
    assert run["cells"][0]["itl_p50_ms"] is not None
    assert run["progress"] is None
    job = runner.jobs[0]
    assert job.target == "http://10.0.0.5:8000"
    assert job.model == "qwen"
    assert job.api_key == API_KEY
    assert job.model_path == "/data/models/qwen"
    assert job.seconds == 10
    assert [j.concurrency for j in runner.jobs] == [1, 2]


def test_defaults_sweep_one_to_sixteen(client, app, runner):
    seed_deployment(app)
    run = wait_status(client, start(client).json()["id"])
    assert run["concurrency_levels"] == [1, 2, 4, 8, 16]
    assert run["seconds_per_level"] == 60
    assert len(run["cells"]) == 5


def test_environment_snapshot_masks_api_key_and_db_never_holds_it(client, app, runner):
    seed_deployment(app)
    run = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])
    env = run["environment"]
    assert env["image_tag"] == "vllm/vllm-openai:v0.25.0"
    assert env["served_model_name"] == "qwen"
    assert env["guidellm_version"] == "0.8.1"
    assert env["gpus"][0]["name"]
    assert "--api-key=***" in env["command"]
    with app.state.session_factory() as db:
        for row in db.query(BenchmarkRun).all():
            assert API_KEY not in json.dumps(
                {c: getattr(row, c) for c in BenchmarkRun.__table__.columns.keys()}
            )


def test_scenarios_set_lengths(client, app):
    seed_deployment(app)
    run_id = start(client, scenario="longform", concurrency_levels=[1]).json()["id"]
    run = wait_status(client, run_id)
    assert (run["prompt_tokens"], run["output_tokens"]) == (256, 1024)


def test_rejects_deployment_not_running(client, app):
    seed_deployment(app, status=DeploymentStatus.STOPPED)
    resp = start(client)
    assert resp.status_code == 409
    assert resp.json()["detail"] == "benchmarks.deployment_not_running"


def test_rejects_when_container_gone(client, app, runner):
    seed_deployment(app)
    runner.info = None
    assert start(client).json()["detail"] == "benchmarks.deployment_not_running"


def test_rejects_unknown_deployment(client):
    resp = start(client)
    assert resp.status_code == 404
    assert resp.json()["detail"] == "deployments.not_found"


def test_rejects_lengths_over_max_model_len(client, app, runner):
    seed_deployment(app)
    runner.info = TargetInfo(
        ip="10.0.0.5", args=[*ARGS, "--max-model-len", "4096"], started_at="t0"
    )
    resp = start(client, scenario="rag")
    assert resp.status_code == 400
    assert resp.json()["detail"] == "benchmarks.context_exceeded"
    with app.state.session_factory() as db:
        assert db.query(BenchmarkRun).count() == 0
    assert start(client, scenario="chat", concurrency_levels=[1]).status_code == 201


@pytest.mark.parametrize(("context_length", "status"), [(1024, 400), (None, 201)])
def test_custom_model_context_length_limits_scenario(client, app, context_length, status):
    recipe_id = client.post("/api/recipes/custom", json={
        "source": "hf", "repo_id": "acme/Tiny-1B", "context_length": context_length,
    }).json()["id"]
    seed_deployment(app, recipe_id=recipe_id)
    resp = start(client, scenario="rag", concurrency_levels=[1])
    assert resp.status_code == status


@pytest.mark.parametrize("body", [
    {"scenario": "unknown"},
    {"concurrency_levels": []},
    {"concurrency_levels": [0]},
    {"concurrency_levels": [2, 2]},
    {"seconds_per_level": 5},
])
def test_rejects_invalid_body(client, app, body):
    seed_deployment(app)
    assert start(client, **body).status_code == 400


def test_one_run_at_a_time(client, app, runner):
    seed_deployment(app)
    runner.block = True
    first = start(client, concurrency_levels=[1])
    assert first.status_code == 201
    second = start(client, concurrency_levels=[1])
    assert second.status_code == 409
    assert second.json()["detail"] == "benchmarks.busy"


def test_cancel_keeps_no_cells_and_removes_load(client, app, runner):
    seed_deployment(app)
    runner.block = True
    run_id = start(client, concurrency_levels=[1, 2]).json()["id"]
    wait_status(client, run_id, statuses=("running",))
    resp = client.post(f"/api/benchmarks/{run_id}/cancel")
    assert resp.status_code == 200
    assert resp.json()["status"] == "canceled"
    assert resp.json()["abort_reason"] == "user_aborted"
    assert resp.json()["cells"] == []
    assert runner.cancelled == 1
    runner.block = False
    assert start(client, concurrency_levels=[1]).status_code == 201


def test_cancel_finished_run_is_invalid(client, app):
    seed_deployment(app)
    run_id = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])["id"]
    resp = client.post(f"/api/benchmarks/{run_id}/cancel")
    assert resp.status_code == 409
    assert resp.json()["detail"] == "benchmarks.invalid_state"
    assert client.post("/api/benchmarks/nope/cancel").status_code == 404


def test_deployment_restart_mid_run_aborts_without_report(client, app, runner):
    seed_deployment(app)
    runner.block = True
    run_id = start(client, concurrency_levels=[1, 2]).json()["id"]
    wait_status(client, run_id, statuses=("running",))
    runner.info = TargetInfo(ip="10.0.0.5", args=list(ARGS), started_at="t1")
    run = wait_status(client, run_id)
    assert run["status"] == "failed"
    assert run["abort_reason"] == "target_changed"
    assert run["cells"] == []
    assert runner.cancelled == 1


def test_config_change_between_levels_aborts(client, app, runner):
    seed_deployment(app)
    runner.block = True
    run_id = start(client, concurrency_levels=[1, 2]).json()["id"]
    wait_status(client, run_id, statuses=("running",))
    with app.state.session_factory() as db:
        db.get(Deployment, "dep1").engine_overrides = '{"params": {"max_model_len": 2048}}'
        db.commit()
    run = wait_status(client, run_id)
    assert run["abort_reason"] == "target_changed"
    with app.state.session_factory() as db:
        assert db.query(BenchmarkCell).count() == 0


def test_load_generator_failure_masks_key_and_keeps_no_cells(client, app, runner):
    seed_deployment(app)
    runner.error = f"exit 1: backend api_key={API_KEY} refused"
    run = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])
    assert run["status"] == "failed"
    assert run["abort_reason"] == "load_generator_failed"
    assert API_KEY not in run["abort_detail"]
    assert run["cells"] == []


def test_unparseable_result_fails(client, app, runner):
    seed_deployment(app)
    runner.raw = "{}"
    run = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])
    assert run["abort_reason"] == "load_generator_failed"


def test_list_newest_first_and_delete(client, app):
    seed_deployment(app)
    first = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])["id"]
    with app.state.session_factory() as db:
        db.get(BenchmarkRun, first).created_at -= 10
        db.commit()
    second = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])["id"]
    listed = client.get("/api/benchmarks").json()
    assert [r["id"] for r in listed] == [second, first]
    assert listed[0]["served_model_name"] == "qwen"
    assert "cells" not in listed[0]
    assert client.delete(f"/api/benchmarks/{first}").status_code == 204
    assert client.get(f"/api/benchmarks/{first}").status_code == 404
    with app.state.session_factory() as db:
        assert {c.run_id for c in db.query(BenchmarkCell).all()} == {second}
    assert client.delete("/api/benchmarks/nope").json()["detail"] == "benchmarks.not_found"


def test_delete_active_run_is_invalid(client, app, runner):
    seed_deployment(app)
    runner.block = True
    run_id = start(client, concurrency_levels=[1]).json()["id"]
    resp = client.delete(f"/api/benchmarks/{run_id}")
    assert resp.status_code == 409
    assert resp.json()["detail"] == "benchmarks.invalid_state"


def test_detail_shows_progress_while_running(client, app, runner):
    seed_deployment(app)
    runner.block = True
    run_id = start(client, concurrency_levels=[4]).json()["id"]
    run = wait_status(client, run_id, statuses=("running",))
    deadline = time.monotonic() + 5
    while run["progress"]["current_concurrency"] is None and time.monotonic() < deadline:
        run = client.get(f"/api/benchmarks/{run_id}").json()
    assert run["progress"]["current_concurrency"] == 4
    assert run["progress"]["level_started_at"] is not None


def test_stream_of_finished_run_sends_snapshot_and_ends(client, app):
    seed_deployment(app)
    run_id = wait_status(client, start(client, concurrency_levels=[1]).json()["id"])["id"]
    with client.stream("GET", f"/api/benchmarks/{run_id}/stream") as resp:
        lines = [line for line in resp.iter_lines() if line.startswith("data: ")]
    assert len(lines) == 1
    assert json.loads(lines[0][6:])["status"] == "completed"
    assert client.get("/api/benchmarks/nope/stream").status_code == 404


def test_stream_follows_active_run_to_terminal(app, runner):
    seed_deployment(app)

    async def scenario():
        with app.state.session_factory() as db:
            run = await service.start(
                db, app.state.session_factory, Settings(), runner,
                deployment_id="dep1", scenario="chat", concurrency_levels=[1, 2],
                seconds_per_level=10, context_length=None,
            )
        events = await service.subscribe(app.state.session_factory, run.id)
        return [json.loads(chunk[6:]) async for chunk in events]

    payloads = asyncio.run(scenario())
    statuses = [p["status"] for p in payloads]
    assert statuses[-1] == "completed"
    assert len(payloads[-1]["cells"]) == 2
    assert any(p["progress"] and p["progress"]["done"] for p in payloads[:-1])


def test_recover_marks_interrupted_runs_and_removes_leftovers(app, runner):
    with app.state.session_factory() as db:
        db.add(BenchmarkRun(
            id="old", deployment_id="dep1", scenario="chat", prompt_tokens=512,
            output_tokens=256, concurrency_levels="[1]", seconds_per_level=60,
            status="running", abort_reason=None, abort_detail=None, environment="{}",
            created_at=1, finished_at=None,
        ))
        db.commit()
    asyncio.run(service.recover(app.state.session_factory, runner))
    with app.state.session_factory() as db:
        row = db.get(BenchmarkRun, "old")
        assert (row.status, row.abort_reason) == ("failed", "interrupted")
        assert row.finished_at is not None
    assert runner.leftovers_removed == 1


def test_lifespan_recovers_runs_without_docker_when_lifecycle_disabled(make_app):
    app = make_app()
    with app.state.session_factory() as db:
        db.add(BenchmarkRun(
            id="old", deployment_id="dep1", scenario="chat", prompt_tokens=512,
            output_tokens=256, concurrency_levels="[1]", seconds_per_level=60,
            status="queued", abort_reason=None, abort_detail=None, environment="{}",
            created_at=1, finished_at=None,
        ))
        db.commit()
    with TestClient(app):
        pass
    with app.state.session_factory() as db:
        assert db.get(BenchmarkRun, "old").abort_reason == "interrupted"


def test_deleting_deployment_keeps_benchmark_reports(client, app):
    seed_deployment(app)
    run_id = wait_status(client, start(client, concurrency_levels=[1, 2]).json()["id"])["id"]
    before = client.get(f"/api/benchmarks/{run_id}").json()
    assert before["status"] == "completed"
    with app.state.session_factory() as db:
        db.delete(db.get(Deployment, "dep1"))
        db.commit()
    resp = client.get(f"/api/benchmarks/{run_id}")
    assert resp.status_code == 200
    after = resp.json()
    assert len(after["cells"]) == 2
    assert after["environment"] == before["environment"]
    assert after["environment"]


def test_start_with_unreachable_docker_is_a_readable_error(app, client, runner):
    async def _daemon_down(container_id):
        raise docker.errors.DockerException("daemon down")

    seed_deployment(app)
    runner.inspect = _daemon_down
    resp = start(client)
    assert resp.status_code == 502
    assert resp.json()["detail"] == "benchmarks.docker_unavailable"
    assert client.get("/api/benchmarks").json() == []


def test_result_that_cannot_be_saved_fails_the_run_and_frees_the_slot(
    client, app, runner, monkeypatch
):
    seed_deployment(app)
    real_parse = guidellm.parse
    monkeypatch.setattr(guidellm, "parse", lambda raw: {**real_parse(raw), "output_tps": None})
    run_id = start(client).json()["id"]
    run = wait_status(client, run_id)
    assert run["status"] == "failed"
    assert run["abort_reason"] == "load_generator_failed"
    assert run["cells"] == []
    monkeypatch.setattr(guidellm, "parse", real_parse)
    assert start(client).status_code == 201


def test_run_left_active_in_the_database_can_still_be_cancelled(client, app):
    seed_deployment(app)
    run_id = start(client).json()["id"]
    wait_status(client, run_id)
    with app.state.session_factory() as db:
        db.get(BenchmarkRun, run_id).status = "running"
        db.commit()
    resp = client.post(f"/api/benchmarks/{run_id}/cancel")
    assert resp.status_code == 200
    assert resp.json()["status"] == "failed"
    assert resp.json()["abort_reason"] == "interrupted"
