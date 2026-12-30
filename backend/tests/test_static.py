from fastapi.testclient import TestClient

from app.main import create_app


def _make_static(tmp_path):
    static = tmp_path / "dist"
    static.mkdir()
    (static / "index.html").write_text("<h1>skeleton</h1>")
    return static


def test_serves_index_html_at_root(tmp_path, monkeypatch):
    monkeypatch.setenv("STATIC_DIR", str(_make_static(tmp_path)))
    client = TestClient(create_app())
    resp = client.get("/")
    assert resp.status_code == 200
    assert "skeleton" in resp.text


def test_api_route_not_shadowed_by_static(tmp_path, monkeypatch):
    monkeypatch.setenv("STATIC_DIR", str(_make_static(tmp_path)))
    client = TestClient(create_app())
    assert client.get("/api/health").status_code == 200


def test_app_boots_without_static_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("STATIC_DIR", str(tmp_path / "nonexistent"))
    client = TestClient(create_app())
    assert client.get("/api/health").status_code == 200
    assert client.get("/").status_code == 404


def test_spa_routes_fall_back_to_index(tmp_path, monkeypatch):
    monkeypatch.setenv("STATIC_DIR", str(_make_static(tmp_path)))
    client = TestClient(create_app())
    resp = client.get("/settings")
    assert resp.status_code == 200
    assert "skeleton" in resp.text
