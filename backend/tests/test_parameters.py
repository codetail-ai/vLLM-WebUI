import json

from conftest import login
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.models import Deployment, Setting
from app.deployments.statuses import DeploymentStatus
from app.parameters import service


def _params(client) -> dict[str, dict]:
    resp = client.get("/api/settings/parameters")
    assert resp.status_code == 200
    return {p["key"]: p for p in resp.json()["parameters"]}


def _add_deployment(app, port: int, status=DeploymentStatus.RUNNING) -> None:
    with app.state.session_factory() as db:
        db.add(Deployment(
            id=f"dep-{port}", recipe_id="r", variant_name="v", model_path="/m",
            port=port, served_model_name="m", engine_overrides=None,
            gpu_indices=json.dumps([0]), api_key_encrypted="enc", container_id="c",
            container_name=f"vllm-{port}", image_tag="t", status=status,
            error_key=None, error_params=None, started_at=None, created_at=1, updated_at=1,
        ))
        db.commit()


def test_parameters_require_login(client):
    assert client.get("/api/settings/parameters").status_code == 401


def test_list_reports_default_env_and_read_only(make_app):
    with TestClient(make_app(DEPLOY_PORT_MIN="9000", MODELS_VOLUME="vol1")) as client:
        login(client)
        params = _params(client)
    assert params["deploy_port_min"] == {
        "key": "deploy_port_min", "type": "int", "value": 9000, "default": 8100,
        "source": "env", "read_only": False, "min": 1024, "max": 65535,
    }
    assert params["deploy_port_max"]["source"] == "default"
    assert params["vllm_default_version"]["type"] == "string"
    assert params["session_ttl_hours"]["value"] == 168
    assert params["models_volume"]["value"] == "vol1"
    assert params["models_volume"]["read_only"] is True
    assert params["docker_network"]["read_only"] is True


def test_put_stores_in_db_and_db_wins_over_env(make_app):
    app = make_app(DEPLOY_HEALTH_TIMEOUT_SECONDS="900")
    with TestClient(app) as client:
        login(client)
        resp = client.put(
            "/api/settings/parameters",
            json={"deploy_health_timeout_seconds": 600, "vllm_default_version": "0.26.1"},
        )
        assert resp.status_code == 200
        params = {p["key"]: p for p in resp.json()["parameters"]}
        assert params["deploy_health_timeout_seconds"]["value"] == 600
        assert params["deploy_health_timeout_seconds"]["source"] == "db"
        assert params["vllm_default_version"]["value"] == "0.26.1"
    with app.state.session_factory() as db:
        effective = service.effective_settings(db, Settings())
    assert effective.deploy_health_timeout_seconds == 600
    assert effective.vllm_default_version == "0.26.1"


def test_put_validation_is_all_or_nothing(client):
    login(client)
    resp = client.put(
        "/api/settings/parameters",
        json={
            "deploy_health_timeout_seconds": 600,
            "session_ttl_hours": 0,
            "vllm_default_version": "latest",
            "deploy_port_min": "8100",
        },
    )
    assert resp.status_code == 400
    body = resp.json()
    assert body["detail"] == "settings.invalid"
    assert body["fields"]["session_ttl_hours"] == {
        "key": "settings.out_of_range", "params": {"min": 1, "max": 8760},
    }
    assert body["fields"]["vllm_default_version"]["key"] == "settings.invalid_format"
    assert body["fields"]["deploy_port_min"]["key"] == "settings.not_integer"
    assert "deploy_health_timeout_seconds" not in body["fields"]
    assert _params(client)["deploy_health_timeout_seconds"]["source"] == "default"


def test_put_rejects_read_only_and_unknown_keys(client):
    login(client)
    resp = client.put(
        "/api/settings/parameters", json={"models_volume": "x", "bogus": 1}
    )
    assert resp.status_code == 400
    fields = resp.json()["fields"]
    assert fields["models_volume"]["key"] == "settings.read_only"
    assert fields["bogus"]["key"] == "settings.unknown_key"


def test_put_rejects_inverted_port_range_against_current_value(client):
    login(client)
    resp = client.put("/api/settings/parameters", json={"deploy_port_min": 8199})
    assert resp.status_code == 400
    assert resp.json()["fields"]["deploy_port_min"]["key"] == "settings.port_range_inverted"


def test_put_rejects_range_that_drops_ports_in_use(make_app):
    app = make_app()
    _add_deployment(app, 8150)
    _add_deployment(app, 9500)
    _add_deployment(app, 8120, status=DeploymentStatus.STOPPED)
    with TestClient(app) as client:
        login(client)
        resp = client.put(
            "/api/settings/parameters",
            json={"deploy_port_min": 8130, "deploy_port_max": 8140},
        )
        assert resp.status_code == 400
        error = resp.json()["fields"]["deploy_port_min"]
        assert error == {
            "key": "settings.port_range_excludes_deployments",
            "params": {"ports": "8120, 8150"},
        }
        ok = client.put(
            "/api/settings/parameters",
            json={"deploy_port_min": 8120, "deploy_port_max": 8150},
        )
        assert ok.status_code == 200


def test_invalid_db_value_falls_back(make_app):
    app = make_app()
    with app.state.session_factory() as db:
        db.add(Setting(key="deploy_port_min", value="not-a-number"))
        db.commit()
        assert service.effective_settings(db, Settings()).deploy_port_min == 8100


def test_precheck_uses_db_values_without_restart(make_app, tmp_path, monkeypatch):
    monkeypatch.setattr("app.deployments.service._docker_used_ports", lambda: set())
    monkeypatch.setattr("app.deployments.service._docker_used_container_names", lambda: set())
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        assert client.put(
            "/api/settings/parameters",
            json={"deploy_port_min": 8300, "deploy_port_max": 8310},
        ).status_code == 200
        resp = client.post("/api/deployments/precheck", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
    assert resp.status_code == 200
    assert resp.json()["port"] == 8300, resp.json()


def test_secret_token_is_stored_encrypted_and_returned_masked(make_app):
    app = make_app()
    token = "hf_abcdefghijklmnop"
    with TestClient(app) as client:
        login(client)
        resp = client.put("/api/settings/parameters", json={"hf_token": token})
        assert resp.status_code == 200
        assert token not in resp.text
        params = _params(client)
    assert params["hf_token"]["type"] == "secret"
    assert params["hf_token"]["value"] == "hf_***nop"
    assert params["hf_token"]["source"] == "db"
    assert params["modelscope_token"]["value"] == ""
    with app.state.session_factory() as db:
        stored = db.get(Setting, "hf_token").value
        assert token not in stored
        assert service.effective_settings(db, Settings()).hf_token == token


def test_short_secret_is_fully_masked_and_empty_clears(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        client.put("/api/settings/parameters", json={"modelscope_token": "short"})
        assert _params(client)["modelscope_token"]["value"] == "***"
        assert client.put(
            "/api/settings/parameters", json={"modelscope_token": ""}
        ).status_code == 200
        assert _params(client)["modelscope_token"]["source"] == "default"
    with app.state.session_factory() as db:
        assert db.get(Setting, "modelscope_token") is None


def test_secret_rejects_masked_echo_and_whitespace(client):
    login(client)
    resp = client.put("/api/settings/parameters", json={"hf_token": "hf_***nop"})
    assert resp.status_code == 400
    assert resp.json()["fields"]["hf_token"]["key"] == "settings.invalid_format"
    assert "hf_***nop" not in resp.text
    resp = client.put("/api/settings/parameters", json={"hf_token": "a b"})
    assert resp.json()["fields"]["hf_token"]["key"] == "settings.invalid_format"


def test_secret_from_env_is_masked(make_app):
    with TestClient(make_app(HF_TOKEN="hf_from_environment")) as client:
        login(client)
        param = _params(client)["hf_token"]
    assert param["source"] == "env"
    assert param["value"] == "hf_***ent"
    assert param["default"] == ""


def test_put_rejects_boolean_for_int_parameter(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        resp = client.put("/api/settings/parameters", json={"session_ttl_hours": True})
        assert resp.status_code == 400
        assert resp.json()["fields"]["session_ttl_hours"]["key"] == "settings.not_integer"
    with app.state.session_factory() as db:
        assert db.get(Setting, "session_ttl_hours") is None
