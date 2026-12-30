import json

VERSION = "0.8.1"
IMAGE = f"ghcr.io/vllm-project/guidellm:v{VERSION}"

RESULT_BEGIN = "VLLM_WEBUI_BENCHMARK_RESULT_BEGIN"
RESULT_END = "VLLM_WEBUI_BENCHMARK_RESULT_END"

WARMUP = "0.1"
COOLDOWN = "0.1"

SCRIPT = f"""set -u
/opt/app-root/bin/guidellm run \\
  --profile "kind=concurrent,streams=${{PERF_CONCURRENCY}},warmup=${{PERF_WARMUP}},cooldown=${{PERF_COOLDOWN}}" \\
  --constraint "kind=max_duration,seconds=${{PERF_SECONDS}}" \\
  --data "kind=synthetic_text,prompt_tokens=${{PERF_INPUT_TOKENS}},output_tokens=${{PERF_OUTPUT_TOKENS}}" \\
  --tokenizer "kind=huggingface_auto,model=${{PERF_TOKENIZER}}" \\
  --seed "kind=static,value=${{PERF_SEED}}" \\
  --metrics kind=generative,sample_size=0 \\
  --output kind=json,path=/results/benchmarks.json \\
  --disable-console-interactive 1>&2 || exit $?
echo {RESULT_BEGIN}
/opt/app-root/bin/python -c 'import json,sys
d=json.load(open("/results/benchmarks.json"))
for b in d["benchmarks"]:
    b.pop("requests",None)
json.dump(d,sys.stdout)'
echo
echo {RESULT_END}
"""  # noqa: E501


def environment(
    *, target: str, model: str, tokenizer: str, api_key: str, concurrency: int,
    prompt_tokens: int, output_tokens: int, seconds: int, seed: int,
) -> dict[str, str]:
    return {
        "GUIDELLM__SPEC__BACKEND": json.dumps({
            "kind": "openai_http", "target": target, "model": model, "api_key": api_key,
            "api_routes": {"/health": "v1/models"},
        }),
        "PERF_TOKENIZER": tokenizer,
        "PERF_CONCURRENCY": str(concurrency),
        "PERF_INPUT_TOKENS": str(prompt_tokens),
        "PERF_OUTPUT_TOKENS": str(output_tokens),
        "PERF_SECONDS": str(seconds),
        "PERF_WARMUP": WARMUP,
        "PERF_COOLDOWN": COOLDOWN,
        "PERF_SEED": str(seed),
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
    }


def extract_result(logs: str) -> str:
    begin = logs.find(RESULT_BEGIN + "\n")
    if begin < 0:
        raise ValueError("result begin marker not found in load generator output")
    rest = logs[begin + len(RESULT_BEGIN) + 1:]
    end = rest.find(RESULT_END)
    if end < 0:
        raise ValueError("result end marker not found in load generator output")
    raw = rest[:end].strip()
    if not raw:
        raise ValueError("load generator result is empty")
    return raw


def _successful(metrics: dict, key: str) -> dict | None:
    return (metrics.get(key) or {}).get("successful")


def _percentile(metrics: dict, key: str, name: str, scale: float = 1) -> float | None:
    dist = _successful(metrics, key)
    if not dist:
        return None
    return dist["percentiles"][name] * scale


def _mean(metrics: dict, key: str) -> float:
    dist = _successful(metrics, key)
    return dist["mean"] if dist else 0


def parse(raw: str) -> dict:
    try:
        doc = json.loads(raw)
    except ValueError as exc:
        raise ValueError(f"decode load generator result: {exc}") from exc
    version = (doc.get("metadata") or {}).get("guidellm_version")
    if version != VERSION:
        raise ValueError(f"load generator result is from version {version!r}: want {VERSION!r}")
    benchmarks = doc.get("benchmarks") or []
    if len(benchmarks) != 1:
        raise ValueError(f"load generator result holds {len(benchmarks)} benchmarks: want 1")
    metrics = benchmarks[0]["metrics"]
    totals = metrics["request_totals"]
    completed, errored = totals["successful"], totals["errored"]
    if completed + errored == 0:
        raise ValueError("load generator result holds no finished requests")
    cell = {
        "completed": completed,
        "errored": errored,
        "error_rate": errored / (completed + errored),
        "output_tps": _mean(metrics, "output_tokens_per_second"),
        "rps": _mean(metrics, "requests_per_second"),
    }
    for column, key, scale in (
        ("ttft", "time_to_first_token_ms", 1),
        ("itl", "inter_token_latency_ms", 1),
        ("latency", "request_latency", 1000),
    ):
        for name in ("p50", "p95", "p99"):
            cell[f"{column}_{name}_ms"] = _percentile(metrics, key, name, scale)
    return cell
