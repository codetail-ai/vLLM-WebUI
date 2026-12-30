from pathlib import Path

import pytest

from recipe_sync.normalize import (
    NormalizeError,
    build_recipe,
    normalize_variant,
)
from recipe_sync.parse import load_recipe_yaml

REPO = Path(__file__).parent / "fixtures" / "repo"


VMODEL = {"model_id": "Org/M", "min_vllm_version": "0.17.0"}


def test_normalize_variant_inherits_model_fields():
    out = normalize_variant("default", {"precision": "bf16", "vram_minimum_gb": 4}, VMODEL)
    assert out == {
        "name": "default", "model_id": "Org/M", "precision": "bf16", "vram_minimum_gb": 4,
        "description": "", "extra_args": [], "min_vllm_version": "0.17.0",
        "extra_env": {}, "modelscope_id": None, "thinking_default": None,
    }
    assert list(out) == [
        "name", "model_id", "precision", "vram_minimum_gb", "description",
        "extra_args", "min_vllm_version", "extra_env", "modelscope_id", "thinking_default",
    ]


def test_normalize_variant_own_fields():
    spec = {
        "model_id": "Org/M-FP4", "precision": "fp4", "vram_minimum_gb": 8,
        "min_vllm_version": "0.19.1", "extra_env": {"VLLM_USE_FLASHINFER_MOE_FP4": "1"},
        "extra_args": ["--kv-cache-dtype", "fp8"], "description": "d",
    }
    out = normalize_variant("fp4", spec, VMODEL)
    assert out["model_id"] == "Org/M-FP4"
    assert out["min_vllm_version"] == "0.19.1"
    assert out["extra_env"] == {"VLLM_USE_FLASHINFER_MOE_FP4": "1"}
    assert out["extra_args"] == ["--kv-cache-dtype", "fp8"]
    assert out["description"] == "d"


def test_normalize_variant_without_any_version():
    out = normalize_variant("d", {"precision": "bf16", "vram_minimum_gb": 4}, {"model_id": "Org/M"})
    assert out["min_vllm_version"] is None


def test_normalize_variant_missing_precision():
    with pytest.raises(NormalizeError, match="precision"):
        normalize_variant("d", {"vram_minimum_gb": 4}, VMODEL)


def _v(name, version, vram=4):
    return {"name": name, "vram_minimum_gb": vram, "min_vllm_version": version}


def _qwen_raw():
    return load_recipe_yaml(REPO / "models/Qwen/Qwen3.5-27B.yaml")


def _qwen_variants(raw):
    return [normalize_variant(n, s, raw["model"]) for n, s in raw["variants"].items()]


def test_build_recipe_lowest_version():
    raw = _qwen_raw()
    variants = [_v("a", "0.19.1"), _v("b", "0.9.0"), _v("c", None)]
    out = build_recipe(raw, "models/Qwen/Qwen3.5-27B.yaml", variants)
    assert out["min_vllm_version"] == "0.9.0"


def test_build_recipe_all_versions_none():
    out = build_recipe(_qwen_raw(), "models/Qwen/Qwen3.5-27B.yaml", [_v("a", None)])
    assert out["min_vllm_version"] is None


def test_build_recipe_keys():
    raw = _qwen_raw()
    out = build_recipe(raw, "models/Qwen/Qwen3.5-27B.yaml", _qwen_variants(raw))
    assert set(out) == {
        "id", "title", "provider", "description", "source_url", "hf_id",
        "architecture", "parameter_count", "active_parameters",
        "context_length", "min_vllm_version", "tasks", "difficulty",
        "base_args", "base_env", "features", "variants", "released_at",
    }
    assert [v["name"] for v in out["variants"]] == ["gptq_int4", "fp8", "default"]


def test_build_recipe_feature_not_mapping():
    raw = _qwen_raw()
    raw["features"] = {"x": "oops"}
    with pytest.raises(NormalizeError):
        build_recipe(raw, "models/Qwen/Qwen3.5-27B.yaml", [_v("a", None)])
