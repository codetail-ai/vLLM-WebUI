from pathlib import Path

import pytest

from recipe_sync.parse import load_recipe_yaml
from recipe_sync.rules import (
    NON_CHAT_KEYWORDS,
    classify_variant,
    is_chat_recipe,
    load_hardware_brands,
    recipe_shape_error,
    variant_repo_id,
)

FIXTURE_REPO = Path(__file__).parent / "fixtures" / "repo"
BRANDS = load_hardware_brands(FIXTURE_REPO)
MODEL = {"model_id": "Org/Model"}
PATH = "models/Org/Model.yaml"


def test_keywords_order():
    assert NON_CHAT_KEYWORDS == (
        "ocr",
        "asr",
        "transcribe",
        "diffusion",
        "whisper",
        "voxtral",
        "translate",
    )


def _classify(*, rel_path=PATH, model=MODEL, spec=None, manual=None):
    return classify_variant(rel_path, model, spec or {}, BRANDS, manual)


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        (
            {"model": {"model_id": "Org/Model-Base"}, "manual": "AMD only"},
            ("manual", "AMD only"),
        ),
        (
            {"rel_path": "models/PaddlePaddle/PaddleOCR-VL-1.6.yaml"},
            ("non_chat", "keyword: ocr"),
        ),
        (
            {"spec": {"model_id": "openai/whisper-large-v3"}},
            ("non_chat", "keyword: whisper"),
        ),
        (
            {"spec": {"model_id": "pfnet/plamo-3-nict-31b-base"}},
            ("base_model", "repo_id: pfnet/plamo-3-nict-31b-base"),
        ),
        (
            {"spec": {"model_id": "nvidia/NVIDIA-Nemotron-Nano-9B-v2-Base"}},
            ("base_model", "repo_id: nvidia/NVIDIA-Nemotron-Nano-9B-v2-Base"),
        ),
        ({"spec": {"model_id": "Org/Database-7B"}}, None),
        ({"spec": {"model_id": "Org/model-baseline"}}, None),
        ({"spec": {"model_id": "Org/model_base"}}, None),
        ({"spec": {"model_id": "Org/foo.base"}}, None),
        (
            {"spec": {"supported_hardware": ["mi355x"]}},
            ("non_nvidia", "supported_hardware: mi355x"),
        ),
        ({"spec": {"supported_hardware": ["mi355x", "h100"]}}, None),
        ({"spec": {"supported_hardware": ["arch:sm100", "mi355x"]}}, None),
        ({"spec": {"supported_hardware": ["xeon6", "arc_pro_b60"]}}, None),
        ({"spec": {"supported_hardware": ["tpu_v6e"]}}, None),
        (
            {"spec": {"supported_hardware": ["mystery_npu"]}},
            ("non_nvidia", "supported_hardware: mystery_npu"),
        ),
        (
            {"spec": {"supported_hardware": ["xeon6", "mi355x"]}},
            ("non_nvidia", "supported_hardware: xeon6, mi355x"),
        ),
        ({"spec": {"supported_hardware": []}}, None),
        (
            {"model": {"model_id": "Org/Model", "nightly_required": True}},
            ("nightly", "nightly_required: true (model)"),
        ),
        (
            {"spec": {"nightly_required": True}},
            ("nightly", "nightly_required: true (variant)"),
        ),
        (
            {
                "model": {"model_id": "Org/Model", "nightly_required": True},
                "spec": {"nightly_required": False},
            },
            None,
        ),
        (
            {"spec": {"min_vllm_version": "nightly"}},
            ("nightly", "min_vllm_version: nightly (variant)"),
        ),
        (
            {"model": {"model_id": "Org/Model", "min_vllm_version": "nightly"}},
            ("nightly", "min_vllm_version: nightly (model)"),
        ),
        (
            {"spec": {"model_id": "Org/X-Base", "supported_hardware": ["mi355x"]}},
            ("base_model", "repo_id: Org/X-Base"),
        ),
        ({}, None),
    ],
)
def test_classify_variant(kwargs, expected):
    assert _classify(**kwargs) == expected


def test_load_hardware_brands_reads_fixture():
    assert BRANDS["h100"] == "NVIDIA"
    assert BRANDS["mi355x"] == "AMD"
    assert BRANDS["xeon6"] == "Intel"


def test_load_hardware_brands_missing_file_raises(tmp_path):
    with pytest.raises(ValueError, match="taxonomy.yaml"):
        load_hardware_brands(tmp_path)


def test_load_hardware_brands_without_profiles_raises(tmp_path):
    (tmp_path / "taxonomy.yaml").write_text("other: 1\n", encoding="utf-8")
    with pytest.raises(ValueError, match="taxonomy.yaml"):
        load_hardware_brands(tmp_path)


def test_variant_repo_id():
    assert variant_repo_id({"model_id": "A/B"}, {"model_id": "C/D"}) == "C/D"
    assert variant_repo_id({"model_id": "A/B"}, {}) == "A/B"
    assert variant_repo_id({"model_id": 123}, {}) == ""


def raw(rel: str) -> dict:
    return load_recipe_yaml(FIXTURE_REPO / rel)


def test_text_recipe_is_chat():
    assert is_chat_recipe(raw("models/openai/gpt-oss-20b.yaml")) is True


def test_multimodal_recipe_is_chat():
    assert is_chat_recipe(raw("models/Qwen/Qwen3.5-27B.yaml")) is True


def test_multimodal_only_ocr_passes_rule():
    assert is_chat_recipe(raw("models/PaddlePaddle/PaddleOCR-VL-1.6.yaml")) is True


def test_omni_excluded_by_rule():
    assert is_chat_recipe(raw("models/testorg/omni-audio.yaml")) is False


def test_embedding_excluded_by_rule():
    assert is_chat_recipe(raw("models/testorg/embedder.yaml")) is False


def test_missing_tasks_excluded():
    assert is_chat_recipe({"meta": {}}) is False
    assert is_chat_recipe({}) is False


@pytest.mark.parametrize(
    ("recipe", "expected"),
    [
        ({"model": {}, "variants": {"d": {}}}, "meta is not a mapping"),
        ({"meta": {}, "model": [], "variants": {"d": {}}}, "model is not a mapping"),
        ({"meta": {}, "model": {}, "variants": None}, "variants is not a mapping"),
        ({"meta": {}, "model": {}, "variants": {}}, "variants is empty"),
        ({"meta": {}, "model": {}, "variants": {"d": {}}}, None),
    ],
)
def test_recipe_shape_error(recipe, expected):
    assert recipe_shape_error(recipe) == expected


def test_classify_scalar_supported_hardware_is_unparseable():
    hit = _classify(spec={"supported_hardware": "h100"})
    assert hit is not None
    assert hit[0] == "unparseable"
    assert "supported_hardware" in hit[1]


def test_classify_non_str_supported_hardware_item_is_unparseable():
    hit = _classify(spec={"supported_hardware": ["h100", 5]})
    assert hit is not None
    assert hit[0] == "unparseable"
    assert "supported_hardware" in hit[1]


@pytest.mark.parametrize("tasks", ["text", ["text", 1], {"text": 1}])
def test_recipe_shape_error_malformed_tasks(tasks):
    error = recipe_shape_error({"meta": {"tasks": tasks}, "model": {}, "variants": {"d": {}}})
    assert error is not None
    assert "meta.tasks" in error
