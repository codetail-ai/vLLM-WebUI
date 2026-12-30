import asyncio
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import models  # noqa: F401
from app.db.base import Base
from app.main import create_app

FIXTURES_DIR = Path(__file__).parent / "fixtures"
ADMIN_USERNAME = "admin1"
ADMIN_PASSWORD = "correct-horse-8"
TEST_MANAGED_LABEL = "vllm-webui-test"


def login(client: TestClient) -> None:
    resp = client.post(
        "/api/auth/setup",
        json={"username": ADMIN_USERNAME, "password": ADMIN_PASSWORD},
    )
    assert resp.status_code == 200


@pytest.fixture
def make_app(tmp_path, monkeypatch):
    def _make(**env: str):
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
        monkeypatch.setenv("STATIC_DIR", str(tmp_path / "no-static"))
        monkeypatch.setenv("MOCK_GPU", "1")
        monkeypatch.setenv("RECIPES_FILE", str(FIXTURES_DIR / "recipes-seed.json"))
        monkeypatch.setenv("LIFECYCLE_ENABLED", "0")
        monkeypatch.setenv("HARDWARE_STREAM_ENABLED", "0")
        monkeypatch.setenv("METRICS_ENABLED", "0")
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        app = create_app()
        Base.metadata.create_all(app.state.engine)
        return app

    return _make


@pytest.fixture
def client(make_app):
    with TestClient(make_app()) as c:
        yield c


STUB_IMAGE = "vllm-webui-stub:test"


@pytest.fixture(scope="session")
def docker_client():
    docker_sdk = pytest.importorskip("docker")
    try:
        cli = docker_sdk.from_env()
        cli.ping()
    except Exception:
        pytest.skip("docker daemon unavailable")
    return cli


@pytest.fixture(scope="session")
def stub_image(docker_client):
    stub_dir = Path(__file__).parent.parent.parent / "docker" / "stub-vllm"
    subprocess.run(["docker", "build", "-t", STUB_IMAGE, str(stub_dir)], check=True)
    return STUB_IMAGE


@pytest.fixture
def clean_containers(docker_client):
    yield
    label = f"managed-by={TEST_MANAGED_LABEL}"
    for container in docker_client.containers.list(all=True, filters={"label": label}):
        container.remove(force=True)


@pytest.fixture(autouse=True)
def _isolated_managed_label(monkeypatch):
    monkeypatch.setenv("DOCKER_MANAGED_LABEL", TEST_MANAGED_LABEL)


@pytest.fixture(autouse=True)
def _isolated_container_names(request, monkeypatch):
    if request.node.get_closest_marker("production_container_names"):
        return
    from app.deployments import service

    original = service.container_name_for
    monkeypatch.setattr(
        service,
        "container_name_for",
        lambda model_id: original(model_id).replace("vllm-", f"{TEST_MANAGED_LABEL}-", 1),
    )


@pytest.fixture(autouse=True)
def _clear_supervisors():
    yield
    from contextlib import suppress as _suppress

    from app.deployments import supervisor

    for sup in list(supervisor._supervisors.values()):
        if sup.task is not None:
            with _suppress(Exception):
                sup.task.cancel()
    supervisor._supervisors.clear()


@pytest.fixture(autouse=True)
def _fresh_admission_lock(monkeypatch):
    from app.deployments import service

    monkeypatch.setattr(service, "_admission", asyncio.Lock())
