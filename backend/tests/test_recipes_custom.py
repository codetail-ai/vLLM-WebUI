import json

import pytest
from conftest import login
from fastapi.testclient import TestClient

from app.db.models import Deployment
from app.deployments.statuses import DeploymentStatus


@pytest.fixture
def mock_client(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as c:
        login(c)
        yield c


def _weights_dir(tmp_path):
    local_dir = tmp_path / "my-model"
    local_dir.mkdir()
    (local_dir / "config.json").write_text("{}")
    (local_dir / "model.safetensors").write_bytes(b"0")
    return local_dir


def _list_item(client, recipe_id):
    return next(r for r in client.get("/api/recipes").json()["recipes"] if r["id"] == recipe_id)


def test_custom_requires_auth(client):
    resp = client.post("/api/recipes/custom", json={"source": "hf", "repo_id": "a/b"})
    assert resp.status_code == 401


def test_list_items_carry_card_fields(mock_client):
    item = _list_item(mock_client, "qwen/qwen3.5-27b")
    assert item["custom"] is False
    assert item["description"]
    assert item["active_parameters"]
    assert item["released_at"] is None
    default = next(v for v in item["variants"] if v["name"] == "default")
    assert default["modelscope_id"] == "Qwen/Qwen3.5-27B"


def test_register_hf_entry_appears_in_catalog(mock_client):
    resp = mock_client.post(
        "/api/recipes/custom",
        json={"source": "hf", "repo_id": "acme/Tiny-1B", "context_length": 8192},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["duplicate"] is False
    recipe_id = body["id"]
    assert recipe_id.startswith("custom/")

    item = _list_item(mock_client, recipe_id)
    assert item["custom"] is True
    assert item["title"] == "Tiny-1B"
    assert item["hf_id"] == "acme/Tiny-1B"
    assert item["context_length"] == 8192
    assert item["variants"] == [{
        "name": "default", "model_id": "acme/Tiny-1B", "precision": "auto",
        "vram_minimum_gb": 0, "modelscope_id": None,
    }]
    assert item["compatibility"]["status"] == "unknown"

    detail = mock_client.get(f"/api/recipes/{recipe_id}")
    assert detail.status_code == 200
    assert detail.json()["custom"] is True
    assert detail.json()["source_url"] == "https://huggingface.co/acme/Tiny-1B"


def test_custom_entry_works_with_download_precheck(mock_client):
    recipe_id = mock_client.post(
        "/api/recipes/custom",
        json={"source": "hf", "repo_id": "Qwen/Qwen3.5-4B", "revision": "main"},
    ).json()["id"]
    resp = mock_client.post(
        "/api/models/precheck",
        json={"recipe_id": recipe_id, "variant_name": "default", "source": "hf"},
    )
    assert resp.status_code == 200
    assert resp.json()["repo_id"] == "Qwen/Qwen3.5-4B"


def test_vram_reference_drives_compatibility(mock_client):
    recipe_id = mock_client.post(
        "/api/recipes/custom",
        json={"source": "hf", "repo_id": "acme/Huge", "vram_reference_gb": 200},
    ).json()["id"]
    compat = _list_item(mock_client, recipe_id)["compatibility"]
    assert compat["status"] == "incompatible"
    assert compat["reason_params"]["required_gb"] == 200


def test_modelscope_entry_sets_modelscope_id(mock_client):
    recipe_id = mock_client.post(
        "/api/recipes/custom",
        json={"source": "modelscope", "repo_id": "LLM-Research/Foo", "name": "Foo MS"},
    ).json()["id"]
    item = _list_item(mock_client, recipe_id)
    assert item["title"] == "Foo MS"
    assert item["variants"][0]["modelscope_id"] == "LLM-Research/Foo"
    detail = mock_client.get(f"/api/recipes/{recipe_id}").json()
    assert detail["source_url"] == "https://www.modelscope.cn/models/LLM-Research/Foo"


def test_duplicate_returns_existing_id(mock_client):
    first = mock_client.post(
        "/api/recipes/custom", json={"source": "hf", "repo_id": "acme/Tiny-1B", "revision": "main"}
    ).json()
    again = mock_client.post(
        "/api/recipes/custom", json={"source": "hf", "repo_id": "acme/Tiny-1B", "revision": "main"}
    )
    assert again.status_code == 200
    assert again.json() == {"id": first["id"], "duplicate": True}
    other = mock_client.post(
        "/api/recipes/custom", json={"source": "hf", "repo_id": "acme/Tiny-1B"}
    )
    assert other.status_code == 201


def test_duplicate_of_snapshot_variant_returns_recipe_id(mock_client):
    resp = mock_client.post(
        "/api/recipes/custom", json={"source": "hf", "repo_id": "qwen/qwen3.5-27b-gptq-int4"}
    )
    assert resp.status_code == 200
    assert resp.json() == {"id": "qwen/qwen3.5-27b", "duplicate": True}


def test_remote_source_requires_repo_id(mock_client):
    resp = mock_client.post("/api/recipes/custom", json={"source": "hf", "repo_id": "no-slash"})
    assert resp.status_code == 400


def test_local_requires_path(mock_client):
    resp = mock_client.post("/api/recipes/custom", json={"source": "local"})
    assert resp.status_code == 400


def test_check_weights(mock_client, tmp_path):
    ok = mock_client.post(
        "/api/recipes/custom/check-weights", json={"path": str(_weights_dir(tmp_path))}
    )
    assert ok.json() == {"state": "ok", "missing": []}
    empty = mock_client.post(
        "/api/recipes/custom/check-weights", json={"path": str(tmp_path / "nothing")}
    )
    assert empty.json()["state"] == "empty"


def test_register_local_with_missing_weights_returns_400(mock_client, tmp_path):
    resp = mock_client.post(
        "/api/recipes/custom", json={"source": "local", "local_path": str(tmp_path / "nothing")}
    )
    assert resp.status_code == 400
    assert resp.json() == {"detail": "models.local.missing_files"}


def test_register_local_creates_completed_download(mock_client, tmp_path):
    local_dir = _weights_dir(tmp_path)
    resp = mock_client.post(
        "/api/recipes/custom", json={"source": "local", "local_path": str(local_dir)}
    )
    assert resp.status_code == 201
    recipe_id = resp.json()["id"]
    item = _list_item(mock_client, recipe_id)
    assert item["title"] == "my-model"
    assert item["hf_id"] == str(local_dir)
    download = mock_client.get(
        "/api/models/downloads", params={"recipe_id": recipe_id, "variant_name": "default"}
    ).json()
    assert download["status"] == "completed"
    assert download["source"] == "local"

    again = mock_client.post(
        "/api/recipes/custom", json={"source": "local", "local_path": f"{local_dir}/"}
    )
    assert again.json() == {"id": recipe_id, "duplicate": True}


def test_delete_custom_entry(mock_client, tmp_path):
    recipe_id = mock_client.post(
        "/api/recipes/custom", json={"source": "local", "local_path": str(_weights_dir(tmp_path))}
    ).json()["id"]
    resp = mock_client.delete(f"/api/recipes/{recipe_id}")
    assert resp.status_code == 204
    assert mock_client.get(f"/api/recipes/{recipe_id}").status_code == 404
    assert all(r["id"] != recipe_id for r in mock_client.get("/api/recipes").json()["recipes"])
    assert (tmp_path / "my-model" / "config.json").is_file()
    assert mock_client.get(
        "/api/models/downloads", params={"recipe_id": recipe_id, "variant_name": "default"}
    ).json() is None


def test_delete_refused_while_deployment_uses_it(mock_client):
    recipe_id = mock_client.post(
        "/api/recipes/custom", json={"source": "hf", "repo_id": "acme/Tiny-1B"}
    ).json()["id"]
    with mock_client.app.state.session_factory() as db:
        db.add(Deployment(
            id="dep1", recipe_id=recipe_id, variant_name="default", model_path="/m",
            port=8100, served_model_name="Tiny-1B", engine_overrides=None,
            gpu_indices=json.dumps([0]), api_key_encrypted="enc", container_id=None,
            container_name="c", image_tag="vllm/vllm-openai:v0.26.0",
            status=DeploymentStatus.STOPPED, error_key=None, error_params=None,
            started_at=None, created_at=1, updated_at=1,
        ))
        db.commit()
    resp = mock_client.delete(f"/api/recipes/{recipe_id}")
    assert resp.status_code == 409
    assert resp.json() == {"detail": "recipes.custom.in_use"}


def test_delete_unknown_custom_entry_returns_404(mock_client):
    assert mock_client.delete("/api/recipes/custom/nope").status_code == 404
