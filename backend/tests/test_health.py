import tomllib
from pathlib import Path

from fastapi.testclient import TestClient

from app.db.session import get_db
from app.main import create_app


def test_health_returns_ok():
    client = TestClient(create_app())
    resp = client.get("/api/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_health_returns_503_when_db_down():
    app = create_app()

    class BrokenSession:
        def execute(self, *_):
            raise RuntimeError("db down")

    def broken_db():
        yield BrokenSession()

    app.dependency_overrides[get_db] = broken_db
    client = TestClient(app)
    resp = client.get("/api/health")
    assert resp.status_code == 503
    assert resp.json() == {"status": "unhealthy"}


def test_openapi_version_follows_pyproject_version():
    pyproject = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())
    assert create_app().version == pyproject["project"]["version"]
