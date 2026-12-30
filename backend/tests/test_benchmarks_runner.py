import asyncio
import json
import threading

import pytest
from conftest import TEST_MANAGED_LABEL
from docker.models.containers import ContainerCollection

from app.benchmarks import guidellm
from app.benchmarks.runner import DockerRunner, LevelJob, RunnerError
from app.config import Settings
from app.deployments import docker_ops


def _job(tmp_path) -> LevelJob:
    model_dir = tmp_path / "models" / "qwen"
    model_dir.mkdir(parents=True)
    return LevelJob(
        run_id="run12345abc", concurrency=2, prompt_tokens=512, output_tokens=256,
        seconds=10, seed=1, target="http://10.0.0.5:8000", model="qwen",
        api_key="sk-secret", model_path=str(model_dir),
    )


@pytest.fixture
def settings(tmp_path, monkeypatch):
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    return Settings()


def _benchmark_containers(docker_client):
    return docker_client.containers.list(all=True, filters={"label": [
        f"managed-by={TEST_MANAGED_LABEL}", docker_ops.LABEL_BENCHMARK,
    ]})


def test_run_level_returns_marked_result_and_removes_container(
    docker_client, stub_image, clean_containers, settings, tmp_path, monkeypatch
):
    monkeypatch.setattr(guidellm, "IMAGE", stub_image)
    monkeypatch.setattr(guidellm, "SCRIPT", (
        "touch /models/qwen/x 2>/dev/null && exit 9; "
        "touch /results/ok || exit 8; "
        f"echo {guidellm.RESULT_BEGIN}; "
        'echo "{\\"c\\": $PERF_CONCURRENCY, \\"k\\": $GUIDELLM__SPEC__BACKEND, '
        '\\"t\\": \\"$PERF_TOKENIZER\\"}"; '
        f"echo {guidellm.RESULT_END}"
    ))
    raw = asyncio.run(DockerRunner(settings).run_level(_job(tmp_path)))
    result = json.loads(raw)
    assert (result["c"], result["t"]) == (2, "/models/qwen")
    assert result["k"]["api_key"] == "sk-secret"
    assert _benchmark_containers(docker_client) == []


def test_run_level_nonzero_exit_raises_with_log_tail(
    docker_client, stub_image, clean_containers, settings, tmp_path, monkeypatch
):
    monkeypatch.setattr(guidellm, "IMAGE", stub_image)
    monkeypatch.setattr(guidellm, "SCRIPT", "echo boom >&2; exit 3")
    with pytest.raises(RunnerError, match="exited with 3.*boom"):
        asyncio.run(DockerRunner(settings).run_level(_job(tmp_path)))
    assert _benchmark_containers(docker_client) == []


def test_cancel_removes_container(
    docker_client, stub_image, clean_containers, settings, tmp_path, monkeypatch
):
    monkeypatch.setattr(guidellm, "IMAGE", stub_image)
    monkeypatch.setattr(guidellm, "SCRIPT", "sleep 600")

    async def scenario():
        task = asyncio.create_task(DockerRunner(settings).run_level(_job(tmp_path)))
        for _ in range(100):
            await asyncio.sleep(0.1)
            if _benchmark_containers(docker_client):
                break
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(scenario())
    assert _benchmark_containers(docker_client) == []


@pytest.mark.parametrize("cancels", [1, 2])
def test_cancel_while_creating_removes_container(
    docker_client, stub_image, clean_containers, settings, tmp_path, monkeypatch, cancels
):
    monkeypatch.setattr(guidellm, "IMAGE", stub_image)
    monkeypatch.setattr(guidellm, "SCRIPT", "sleep 600")
    created, release = threading.Event(), threading.Event()
    real_create = ContainerCollection.create

    def slow_create(self, *args, **kwargs):
        container = real_create(self, *args, **kwargs)
        created.set()
        release.wait(10)
        return container

    monkeypatch.setattr(ContainerCollection, "create", slow_create)

    async def scenario():
        task = asyncio.create_task(DockerRunner(settings).run_level(_job(tmp_path)))
        assert await asyncio.to_thread(created.wait, 10)
        for _ in range(cancels):
            task.cancel()
            await asyncio.sleep(0.05)
        release.set()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(scenario())
    assert _benchmark_containers(docker_client) == []


def test_inspect_and_remove_leftovers(docker_client, stub_image, clean_containers, settings):
    target = docker_client.containers.run(
        stub_image, detach=True, labels={"managed-by": TEST_MANAGED_LABEL},
        command=["--api-key=sk-x", "--max-model-len", "4096"],
    )
    leftover = docker_client.containers.create(
        stub_image, labels={"managed-by": TEST_MANAGED_LABEL, docker_ops.LABEL_BENCHMARK: "r"},
    )
    runner = DockerRunner(settings)
    info = asyncio.run(runner.inspect(target.id))
    assert info is not None and info.ip and info.started_at
    assert "--max-model-len" in info.args
    assert asyncio.run(runner.inspect("does-not-exist")) is None
    asyncio.run(runner.remove_leftovers())
    assert docker_client.containers.list(all=True, filters={"id": leftover.id}) == []
    assert docker_client.containers.list(all=True, filters={"id": target.id}) != []
