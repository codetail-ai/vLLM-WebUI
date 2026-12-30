import sys

from conftest import login
from fastapi.testclient import TestClient


def test_recipes_requires_auth(client):
    assert client.get("/api/recipes").status_code == 401


def test_list_recipes_with_default_24gb(client):
    login(client)
    resp = client.get("/api/recipes")
    assert resp.status_code == 200
    data = resp.json()
    assert data["source"]["repo"] == "vllm-project/recipes"
    ids = [r["id"] for r in data["recipes"]]
    assert len(ids) == 6
    assert ids == sorted(ids)
    qwen = next(r for r in data["recipes"] if r["id"] == "qwen/qwen3.5-27b")
    assert qwen["compatibility"]["status"] == "compatible"
    assert qwen["compatibility"]["best_variant"] == "gptq_int4"
    assert qwen["variants"][0] == {
        "name": "gptq_int4",
        "model_id": "Qwen/Qwen3.5-27B-GPTQ-Int4",
        "precision": "int4",
        "vram_minimum_gb": 17,
        "modelscope_id": "Qwen/Qwen3.5-27B-GPTQ-Int4",
    }
    assert qwen["source_url"] == "https://recipes.vllm.ai/Qwen/Qwen3.5-27B"
    assert qwen["hf_id"] == "Qwen/Qwen3.5-27B"
    assert "base_args" not in qwen
    assert "features" not in qwen


def test_list_recipes_with_8gb(make_app):
    with TestClient(make_app(MOCK_GPU_VRAM_GB="8")) as client:
        login(client)
        data = client.get("/api/recipes").json()
    qwen = next(r for r in data["recipes"] if r["id"] == "qwen/qwen3.5-27b")
    assert qwen["compatibility"]["status"] == "incompatible"
    assert qwen["compatibility"]["reason_key"] == "recipes.incompatible.vram"
    assert qwen["compatibility"]["reason_params"] == {"required_gb": 17, "available_gb": 8.0}
    llama = next(r for r in data["recipes"] if r["id"] == "meta-llama/llama-3.1-8b-instruct")
    assert llama["compatibility"]["status"] == "compatible"


def test_list_recipes_no_gpu_all_unknown(make_app, monkeypatch):
    monkeypatch.setitem(sys.modules, "pynvml", None)
    with TestClient(make_app(MOCK_GPU="0")) as client:
        login(client)
        data = client.get("/api/recipes").json()
    assert {r["compatibility"]["status"] for r in data["recipes"]} == {"unknown"}


def test_recipe_detail(client):
    login(client)
    resp = client.get("/api/recipes/qwen/qwen3.5-27b")
    assert resp.status_code == 200
    data = resp.json()
    assert data["hf_id"] == "Qwen/Qwen3.5-27B"
    assert "modelscope_id" not in data
    default = next(v for v in data["variants"] if v["name"] == "default")
    assert default["modelscope_id"] == "Qwen/Qwen3.5-27B"
    assert data["base_args"] == ["--trust-remote-code"]
    assert "tool_calling" in data["features"]
    assert data["variants"][0]["model_id"] == "Qwen/Qwen3.5-27B-GPTQ-Int4"
    assert data["variants"][0]["extra_args"] == []
    assert data["compatibility"]["variants"][0] == {"name": "gptq_int4", "fits": True}


def test_recipe_detail_not_found(client):
    login(client)
    resp = client.get("/api/recipes/nope/nothing")
    assert resp.status_code == 404
    assert resp.json() == {"detail": "recipes.not_found"}


def test_list_item_allows_null_min_version(client):
    from app.recipes.compatibility import Compatibility
    from app.recipes.router import _list_item

    recipe = next(
        r for r in client.app.state.recipe_snapshot.recipes if r.id == "qwen/qwen3.5-27b"
    )
    compat = Compatibility(status="unknown", best_variant=None, reason_key=None,
                           reason_params=None, variants=[])
    item = _list_item(recipe.model_copy(update={"min_vllm_version": None}), compat)
    assert item.min_vllm_version is None
