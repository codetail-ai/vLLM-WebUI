import json

import pytest
from conftest import FIXTURES_DIR

from app.benchmarks import guidellm

RAW = (FIXTURES_DIR / "guidellm-v0.8.1.json").read_text(encoding="utf-8")


def test_image_pins_guidellm_version():
    assert guidellm.VERSION == "0.8.1"
    assert guidellm.IMAGE == "ghcr.io/vllm-project/guidellm:v0.8.1"


def test_api_key_stays_out_of_the_load_generator_command_line():
    environment = guidellm.environment(
        target="http://10.0.0.5:8000", model="qwen", tokenizer="/models/qwen", api_key='k"1',
        concurrency=1, prompt_tokens=8, output_tokens=8, seconds=10, seed=1,
    )
    assert "API_KEY" not in guidellm.SCRIPT
    assert "--backend" not in guidellm.SCRIPT
    assert json.loads(environment["GUIDELLM__SPEC__BACKEND"]) == {
        "kind": "openai_http", "target": "http://10.0.0.5:8000", "model": "qwen",
        "api_key": 'k"1', "api_routes": {"/health": "v1/models"},
    }


def test_extract_result_between_markers():
    logs = f"noise\n{guidellm.RESULT_BEGIN}\n{RAW}\n{guidellm.RESULT_END}\ntrailing\n"
    assert json.loads(guidellm.extract_result(logs)) == json.loads(RAW)


@pytest.mark.parametrize("logs", [
    "no markers",
    f"{guidellm.RESULT_BEGIN}\n{{}}",
    f"{guidellm.RESULT_BEGIN}\n\n{guidellm.RESULT_END}",
])
def test_extract_result_rejects_missing_or_empty(logs):
    with pytest.raises(ValueError):
        guidellm.extract_result(logs)


def test_parse_real_output():
    cell = guidellm.parse(RAW)
    assert cell["completed"] == 50
    assert cell["errored"] == 0
    assert cell["error_rate"] == 0
    assert cell["ttft_p50_ms"] == pytest.approx(11.0426, abs=1e-3)
    assert cell["itl_p95_ms"] == pytest.approx(10.025, abs=1e-3)
    assert cell["latency_p99_ms"] == pytest.approx(323, abs=1)
    assert cell["output_tps"] == pytest.approx(197.75, abs=1e-2)
    assert cell["rps"] == pytest.approx(6.0, abs=1e-2)


def test_parse_error_rate_counts_errored():
    doc = json.loads(RAW)
    doc["benchmarks"][0]["metrics"]["request_totals"].update(successful=30, errored=10)
    cell = guidellm.parse(json.dumps(doc))
    assert cell["error_rate"] == pytest.approx(0.25)


def test_parse_rejects_other_version():
    doc = json.loads(RAW)
    doc["metadata"]["guidellm_version"] = "0.9.0"
    with pytest.raises(ValueError):
        guidellm.parse(json.dumps(doc))


def test_parse_rejects_no_finished_requests():
    doc = json.loads(RAW)
    doc["benchmarks"][0]["metrics"]["request_totals"].update(successful=0, errored=0)
    with pytest.raises(ValueError):
        guidellm.parse(json.dumps(doc))


def test_parse_all_errored_leaves_latency_empty():
    doc = json.loads(RAW)
    metrics = doc["benchmarks"][0]["metrics"]
    metrics["request_totals"].update(successful=0, errored=5)
    for key in list(metrics):
        if key != "request_totals":
            metrics[key] = {"successful": None}
    cell = guidellm.parse(json.dumps(doc))
    assert cell["error_rate"] == 1
    assert cell["ttft_p50_ms"] is None
    assert cell["output_tps"] == 0


def test_env_never_leaks_into_script_and_sets_offline():
    env = guidellm.environment(
        target="http://10.0.0.5:8000", model="qwen", tokenizer="/models/qwen",
        api_key="secret-key", concurrency=4, prompt_tokens=512, output_tokens=256,
        seconds=60, seed=7,
    )
    assert "secret-key" in env["GUIDELLM__SPEC__BACKEND"]
    assert "secret-key" not in guidellm.SCRIPT
    assert env["HF_HUB_OFFLINE"] == "1"
    assert env["TRANSFORMERS_OFFLINE"] == "1"
    assert env["PERF_CONCURRENCY"] == "4"
    assert env["PERF_SECONDS"] == "60"
