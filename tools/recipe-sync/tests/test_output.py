import json
from pathlib import Path

import pytest
from jsonschema import ValidationError

from recipe_sync.output import (
    build_snapshot,
    def_error,
    load_schema,
    validate_snapshot,
    write_snapshot,
)

SCHEMA_V2 = Path(__file__).resolve().parents[3] / "data" / "recipes" / "recipes-v2.schema.json"
VARIANT_V2 = {
    "name": "default", "model_id": "B-Org/Model", "precision": "bf16", "vram_minimum_gb": 4,
    "description": "", "extra_args": [], "min_vllm_version": "0.17.0", "extra_env": {},
    "modelscope_id": None,
}
RECIPE_B = {
    "id": "b-org/model", "title": "B", "provider": "B", "description": "",
    "source_url": "https://recipes.vllm.ai/b-org/model", "hf_id": "B-Org/Model",
    "architecture": "dense", "parameter_count": "1B",
    "active_parameters": "1B", "context_length": 8192, "min_vllm_version": "0.17.0",
    "tasks": ["text"], "difficulty": "beginner", "base_args": [], "base_env": {},
    "features": {},
    "variants": [VARIANT_V2],
}
RECIPE_A = {**RECIPE_B, "id": "a-org/model", "hf_id": "A-Org/Model",
            "source_url": "https://recipes.vllm.ai/a-org/model"}
COMMIT = "5b52d0867da7b7f06563456f20ef1b5281e3528f"


def test_build_snapshot_sorts_by_id():
    snap = build_snapshot([RECIPE_B, RECIPE_A], "vllm-project/recipes", COMMIT, "2026-07-12")
    assert snap["schema_version"] == 2
    assert snap["source"] == {
        "repo": "vllm-project/recipes", "commit": COMMIT, "synced_at": "2026-07-12"
    }
    assert [r["id"] for r in snap["recipes"]] == ["a-org/model", "b-org/model"]


def test_validate_snapshot_accepts_valid_and_rejects_invalid():
    snap = build_snapshot([RECIPE_A], "vllm-project/recipes", COMMIT, "2026-07-12")
    validate_snapshot(snap, load_schema(SCHEMA_V2))
    bad = build_snapshot([{**RECIPE_A, "architecture": "quantum"}],
                         "vllm-project/recipes", COMMIT, "2026-07-12")
    with pytest.raises(ValidationError):
        validate_snapshot(bad, load_schema(SCHEMA_V2))


def test_write_snapshot_stable_bytes(tmp_path):
    snap = build_snapshot([RECIPE_B, RECIPE_A], "vllm-project/recipes", COMMIT, "2026-07-12")
    out1, out2 = tmp_path / "a.json", tmp_path / "b.json"
    write_snapshot(snap, out1)
    write_snapshot(snap, out2)
    assert out1.read_bytes() == out2.read_bytes()
    text = out1.read_text(encoding="utf-8")
    assert text.endswith("\n")
    assert json.loads(text)["recipes"][0]["id"] == "a-org/model"


SNAP_V2 = {
    "schema_version": 2,
    "source": {"repo": "vllm-project/recipes", "commit": COMMIT, "synced_at": "2026-07-12"},
    "recipes": [RECIPE_B],
}


def _snap_v2(recipe=None, variant=None):
    r = {**RECIPE_B, **(recipe or {})}
    r["variants"] = [{**VARIANT_V2, **(variant or {})}]
    return {**SNAP_V2, "recipes": [r]}


def test_v2_schema_accepts_valid_and_null_versions():
    schema = load_schema(SCHEMA_V2)
    from jsonschema import Draft202012Validator
    Draft202012Validator(schema).validate(SNAP_V2)
    Draft202012Validator(schema).validate(
        _snap_v2({"min_vllm_version": None}, {"min_vllm_version": None})
    )


def test_v2_schema_accepts_null_versions():
    validate_snapshot(
        _snap_v2({"min_vllm_version": None}, {"min_vllm_version": None}), load_schema(SCHEMA_V2)
    )


def test_v2_schema_rejects_nightly():
    with pytest.raises(ValidationError):
        validate_snapshot(
            _snap_v2(variant={"min_vllm_version": "nightly"}), load_schema(SCHEMA_V2)
        )


def test_v2_schema_rejects_recipe_level_modelscope_id():
    with pytest.raises(ValidationError):
        validate_snapshot(_snap_v2({"modelscope_id": None}), load_schema(SCHEMA_V2))


def test_def_error_reports_path():
    schema = load_schema(SCHEMA_V2)
    err = def_error(schema, "variant", {**VARIANT_V2, "extra_env": {"FOO": 1}})
    assert err is not None and err.startswith("extra_env/FOO: ")
    assert def_error(schema, "variant", VARIANT_V2) is None


def test_def_error_rejects_float_version():
    schema = load_schema(SCHEMA_V2)
    err = def_error(schema, "variant", {**VARIANT_V2, "min_vllm_version": 0.18})
    assert err is not None and err.startswith("min_vllm_version: ")
