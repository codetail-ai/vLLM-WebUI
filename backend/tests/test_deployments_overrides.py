import json
import re
from pathlib import Path

import pytest

from app.deployments import overrides as ov


def test_validate_params_accepts_known_valid():
    ov.validate_params({"max_model_len": 8192, "gpu_memory_utilization": 0.8})


def test_validate_params_rejects_unknown_key():
    with pytest.raises(ov.OverrideValidationError):
        ov.validate_params({"nope": 1})


@pytest.mark.parametrize("value", [0, -1, 1.5, True, "8192"])
def test_validate_params_rejects_bad_max_model_len(value):
    with pytest.raises(ov.OverrideValidationError):
        ov.validate_params({"max_model_len": value})


@pytest.mark.parametrize("value", [0, 1.01, -0.1, True, "0.8"])
def test_validate_params_rejects_bad_gpu_util(value):
    with pytest.raises(ov.OverrideValidationError):
        ov.validate_params({"gpu_memory_utilization": value})


def test_validate_params_accepts_gpu_util_boundary_one():
    ov.validate_params({"gpu_memory_utilization": 1})


def test_parse_extra_args_splits_tokens():
    assert ov.parse_extra_args("--dtype bfloat16 --enforce-eager") == [
        "--dtype", "bfloat16", "--enforce-eager",
    ]


def test_parse_extra_args_empty_is_empty_list():
    assert ov.parse_extra_args("") == []


def test_parse_extra_args_rejects_control_flag():
    with pytest.raises(ov.OverrideValidationError):
        ov.parse_extra_args("--model /evil")


def test_parse_extra_args_rejects_managed_flag():
    with pytest.raises(ov.OverrideValidationError):
        ov.parse_extra_args("--gpu-memory-utilization 0.5")


def test_parse_extra_args_rejects_managed_flag_equals_form():
    with pytest.raises(ov.OverrideValidationError):
        ov.parse_extra_args("--gpu-memory-utilization=0.5")


def test_build_overrides_roundtrips_via_dump_and_parse():
    built = ov.build_overrides(
        {"gpu_memory_utilization": 0.8}, "--dtype bfloat16"
    )
    dumped = ov.dump_overrides(built)
    assert json.loads(dumped) == {
        "params": {"gpu_memory_utilization": 0.8},
        "extra_args": ["--dtype", "bfloat16"],
    }
    parsed = ov.parse_overrides(dumped)
    assert parsed.params == {"gpu_memory_utilization": 0.8}
    assert parsed.extra_args == ["--dtype", "bfloat16"]


def test_parse_overrides_none_is_empty():
    result = ov.parse_overrides(None)
    assert result.is_empty()


def test_startup_timeout_roundtrips_and_is_not_a_flag():
    built = ov.build_overrides({}, "", startup_timeout_minutes=90)
    assert not built.is_empty()
    dumped = ov.dump_overrides(built)
    assert json.loads(dumped) == {"params": {}, "extra_args": [], "startup_timeout_minutes": 90}
    assert ov.parse_overrides(dumped).startup_timeout_minutes == 90


def test_dump_without_startup_timeout_keeps_legacy_shape():
    dumped = ov.dump_overrides(ov.build_overrides({"max_model_len": 8192}, ""))
    assert json.loads(dumped) == {"params": {"max_model_len": 8192}, "extra_args": []}


@pytest.mark.parametrize("value", [0, 1441, -5, 1.5, True, "30"])
def test_startup_timeout_rejects_out_of_range(value):
    with pytest.raises(ov.OverrideValidationError):
        ov.build_overrides({}, "", startup_timeout_minutes=value)


@pytest.mark.parametrize("value", [1, 1440])
def test_startup_timeout_accepts_boundaries(value):
    built = ov.build_overrides({}, "", startup_timeout_minutes=value)
    assert built.startup_timeout_minutes == value


def test_image_tag_and_env_roundtrip():
    built = ov.build_overrides({}, "", image_tag="v0.26.0", env={"VLLM_LOGGING_LEVEL": "DEBUG"})
    assert not built.is_empty()
    dumped = ov.dump_overrides(built)
    assert json.loads(dumped) == {
        "params": {}, "extra_args": [], "image_tag": "v0.26.0",
        "env": {"VLLM_LOGGING_LEVEL": "DEBUG"},
    }
    parsed = ov.parse_overrides(dumped)
    assert parsed.image_tag == "v0.26.0"
    assert parsed.env == {"VLLM_LOGGING_LEVEL": "DEBUG"}


def test_empty_env_is_not_written():
    built = ov.build_overrides({}, "", env={})
    assert built.is_empty()
    assert json.loads(ov.dump_overrides(built)) == {"params": {}, "extra_args": []}


@pytest.mark.parametrize("key", ["lower", "1ABC", "A-B", "", "A B"])
def test_env_rejects_invalid_key(key):
    with pytest.raises(ov.OverrideValidationError):
        ov.build_overrides({}, "", env={key: "x"})


@pytest.mark.parametrize(
    "key", ["CUDA_VISIBLE_DEVICES", "NVIDIA_VISIBLE_DEVICES", "VLLM_API_KEY"]
)
def test_env_rejects_reserved_key(key):
    with pytest.raises(ov.OverrideValidationError):
        ov.build_overrides({}, "", env={key: "0"})


def test_env_rejects_non_string_value():
    with pytest.raises(ov.OverrideValidationError):
        ov.build_overrides({}, "", env={"A": 1})


@pytest.mark.parametrize("tag", ["", "evil/image:latest", "a b", "-x", "v0.25.0@sha256"])
def test_image_tag_rejects_invalid(tag):
    with pytest.raises(ov.OverrideValidationError):
        ov.build_overrides({}, "", image_tag=tag)


def test_frontend_constants_match_backend():
    web_src = Path(__file__).resolve().parents[2] / "web" / "src"
    deploy_dir = web_src / "ui" / "components" / "deploy"
    summary = (deploy_dir / "DeploySummaryPanel.tsx").read_text(encoding="utf-8")
    banner = (deploy_dir / "ErrorBanner.tsx").read_text(encoding="utf-8")

    managed = re.search(r"managedFlags\s*=\s*new Set\(\[(.*?)\]\)", summary, re.S)
    maximum = re.search(r"MAX_STARTUP_TIMEOUT_MINUTES\s*=\s*(\d+)", banner)
    assert managed and maximum

    assert set(re.findall(r'"([^"]+)"', managed.group(1))) == ov.MANAGED_FLAGS
    assert int(maximum.group(1)) == ov.STARTUP_TIMEOUT_MAX_MINUTES


@pytest.mark.parametrize(
    "raw",
    ["--api_key x", "--served_model_name=y", "--max_model_len 8192", "--gpu_memory-utilization 1"],
)
def test_parse_extra_args_rejects_underscore_spellings(raw):
    with pytest.raises(ov.OverrideValidationError):
        ov.parse_extra_args(raw)


def test_parse_extra_args_keeps_tokens_as_written():
    assert ov.parse_extra_args("--kv_cache_dtype fp8 --rope.my_key=a_b") == [
        "--kv_cache_dtype", "fp8", "--rope.my_key=a_b",
    ]


def test_flag_value_takes_the_last_occurrence_in_any_spelling():
    args = ["--max-model-len", "1", "--max_model_len=2", "--max-model-len", "3"]
    assert ov.flag_value(args, "--max-model-len") == "3"
    assert ov.flag_value(args[:3], "--max-model-len") == "2"
    assert ov.flag_value(["--max-model-len"], "--max-model-len") is None
    assert ov.flag_value(args, "--dtype") is None


def test_without_flag_drops_every_spelling_with_its_values():
    args = ["--a", "1", "--served-model-name", "x", "y", "--served_model_name=z", "--b"]
    assert ov.without_flag(args, "--served-model-name") == ["--a", "1", "--b"]


def test_without_flag_drops_negative_number_value():
    args = ["--max-model-len", "-1", "-tp", "2"]
    assert ov.without_flag(args, "--max-model-len") == ["-tp", "2"]


@pytest.mark.parametrize("raw", [
    "--tensor-parallel-size two", "--tensor-parallel-size 0", "--tensor-parallel-size=-1",
    "--tensor-parallel-size", "-tp 1.5",
])
def test_tensor_parallel_size_must_be_a_positive_integer(raw):
    with pytest.raises(ov.OverrideValidationError):
        ov.parse_extra_args(raw)
