import pytest
from fastapi.testclient import TestClient

USERNAME = "admin1"
PASSWORD = "correct-horse-8"


@pytest.fixture
def probe_client(make_app):
    app = make_app()

    @app.get("/api/protected-probe")
    def probe() -> dict[str, str]:
        return {"status": "ok"}

    return TestClient(app)


def test_protected_route_requires_session(probe_client):
    resp = probe_client.get("/api/protected-probe")
    assert resp.status_code == 401
    assert resp.json() == {"detail": "auth.unauthorized"}


def test_unknown_api_path_also_intercepted(probe_client):
    assert probe_client.get("/api/does-not-exist").status_code == 401


def test_exempt_paths_accessible_without_session(probe_client):
    assert probe_client.get("/api/health").status_code == 200
    assert probe_client.get("/api/auth/status").status_code == 200


def test_protected_route_accessible_after_setup(probe_client):
    resp = probe_client.post("/api/auth/setup", json={"username": USERNAME, "password": PASSWORD})
    assert resp.status_code == 200
    assert probe_client.get("/api/protected-probe").status_code == 200


def test_invalid_token_rejected(probe_client):
    probe_client.cookies.set("vllm_webui_session", "forged-token")
    assert probe_client.get("/api/protected-probe").status_code == 401


def test_non_api_paths_not_intercepted(probe_client):
    assert probe_client.get("/").status_code == 404
