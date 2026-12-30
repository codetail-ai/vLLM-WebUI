import json
from pathlib import Path

import pytest

from app.recipes.store import RecipeSnapshotError, load_snapshot

FIXTURES = Path(__file__).parent / "fixtures"
SEED = FIXTURES / "recipes-seed.json"


def test_load_snapshot_parses_seed():
    snap = load_snapshot(SEED)
    assert snap.schema_version == 2
    assert snap.source.repo == "vllm-project/recipes"
    assert [r.id for r in snap.recipes] == [
        "google/gemma-4-12b-it",
        "meta-llama/llama-3.1-8b-instruct",
        "openai/gpt-oss-20b",
        "qwen/qwen3.5-27b",
        "qwen/qwen3.5-4b",
        "test/stub-slow",
    ]
    qwen = next(r for r in snap.recipes if r.id == "qwen/qwen3.5-27b")
    assert [v.name for v in qwen.variants] == ["gptq_int4", "fp8", "default"]
    assert qwen.variants[0].model_id == "Qwen/Qwen3.5-27B-GPTQ-Int4"
    assert qwen.variants[0].vram_minimum_gb == 17
    assert qwen.variants[0].modelscope_id == "Qwen/Qwen3.5-27B-GPTQ-Int4"
    assert "tool_calling" in qwen.features
    llama = next(r for r in snap.recipes if r.id == "meta-llama/llama-3.1-8b-instruct")
    assert llama.variants[0].extra_args == ["--kv-cache-dtype", "fp8"]
    assert llama.variants[-1].name == "default"
    assert llama.variants[-1].modelscope_id == "LLM-Research/Meta-Llama-3.1-8B-Instruct"


def test_v1_snapshot_rejected(tmp_path):
    data = json.loads(SEED.read_text(encoding="utf-8"))
    data["schema_version"] = 1
    old = tmp_path / "recipes.json"
    old.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(RecipeSnapshotError):
        load_snapshot(old)


def test_real_snapshot_loads():
    real = Path(__file__).resolve().parents[2] / "data" / "recipes" / "recipes-v2.json"
    snap = load_snapshot(real)
    assert len(snap.recipes) >= 5


def test_missing_file_fails_fast(tmp_path):
    with pytest.raises(RecipeSnapshotError, match="not found"):
        load_snapshot(tmp_path / "nope.json")


def test_invalid_json_fails_fast(tmp_path):
    bad = tmp_path / "recipes.json"
    bad.write_text("{not json", encoding="utf-8")
    with pytest.raises(RecipeSnapshotError, match="invalid JSON"):
        load_snapshot(bad)


def test_schema_violation_fails_fast(tmp_path):
    data = json.loads(SEED.read_text(encoding="utf-8"))
    del data["recipes"][0]["variants"]
    bad = tmp_path / "recipes.json"
    bad.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(RecipeSnapshotError, match="recipes.json"):
        load_snapshot(bad)


def test_create_app_fails_fast_when_snapshot_missing(tmp_path, monkeypatch):
    from app.main import create_app

    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("STATIC_DIR", str(tmp_path / "no-static"))
    monkeypatch.setenv("RECIPES_FILE", str(tmp_path / "missing.json"))
    with pytest.raises(RecipeSnapshotError):
        create_app()


def test_create_app_exposes_snapshot(client):
    assert client.app.state.recipe_snapshot.schema_version == 2
