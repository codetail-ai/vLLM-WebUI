import math
from collections.abc import Sequence
from dataclasses import dataclass

from app.metrics.prometheus import KV_CACHE, Scrape

WINDOW_SECONDS = 120.0

TTFT = "vllm:time_to_first_token_seconds"
E2E = "vllm:e2e_request_latency_seconds"

SERVICE_FIELDS = (
    "input_tps", "output_tps", "rps",
    "ttft_p50_ms", "ttft_p95_ms", "e2e_p50_ms", "e2e_p95_ms",
    "waiting", "running", "kv_cache_pct",
)
SERIES_FIELDS = tuple(f for f in SERVICE_FIELDS if f != "rps")


@dataclass(frozen=True)
class Sample:
    ts: float
    scrape: Scrape | None


def window_start(samples: Sequence[Sample], i: int) -> Sample | None:
    end = samples[i]
    if end.scrape is None:
        return None
    start = None
    for j in range(i - 1, -1, -1):
        sample = samples[j]
        if sample.scrape is None or end.ts - sample.ts > WINDOW_SECONDS:
            break
        start = sample
    return start


def _delta(a: Scrape, b: Scrape, name: str) -> float | None:
    if name not in a.values or name not in b.values:
        return None
    delta = b.values[name] - a.values[name]
    return None if delta < 0 else delta


def histogram_quantile(q: float, buckets: dict[float, float]) -> float | None:
    bounds = sorted(buckets)
    total = buckets.get(math.inf, 0.0)
    if total <= 0:
        return None
    rank = q * total
    lower, lower_count = 0.0, 0.0
    for bound in bounds:
        count = buckets[bound]
        if count >= rank:
            if math.isinf(bound):
                return lower
            if count == lower_count:
                return bound
            return lower + (bound - lower) * (rank - lower_count) / (count - lower_count)
        lower, lower_count = bound, count
    return None


def _bucket_deltas(a: Scrape, b: Scrape, hist: str) -> dict[float, float] | None:
    before, after = a.buckets.get(hist), b.buckets.get(hist)
    if before is None or after is None:
        return None
    deltas = {}
    for bound, count in after.items():
        delta = count - before.get(bound, 0.0)
        if delta < 0:
            return None
        deltas[bound] = delta
    return deltas


def _quantile_ms(q: float, a: Scrape, b: Scrape, hist: str) -> float | None:
    deltas = _bucket_deltas(a, b, hist)
    value = histogram_quantile(q, deltas) if deltas else None
    return None if value is None else value * 1000


def _kv_cache_pct(scrape: Scrape) -> float | None:
    for name in KV_CACHE:
        if name in scrape.values:
            return scrape.values[name] * 100
    return None


def service_point(samples: Sequence[Sample], i: int) -> dict[str, float | None]:
    point: dict[str, float | None] = dict.fromkeys(SERVICE_FIELDS)
    end = samples[i].scrape
    if end is None:
        return point
    point["waiting"] = end.values.get("vllm:num_requests_waiting")
    point["running"] = end.values.get("vllm:num_requests_running")
    point["kv_cache_pct"] = _kv_cache_pct(end)
    start_sample = window_start(samples, i)
    if start_sample is None:
        return point
    start = start_sample.scrape
    seconds = samples[i].ts - start_sample.ts

    def rate(name: str) -> float | None:
        delta = _delta(start, end, name)
        return None if delta is None else delta / seconds

    point["output_tps"] = rate("vllm:generation_tokens_total")
    point["input_tps"] = rate("vllm:prompt_tokens_total")
    point["rps"] = rate("vllm:request_success_total")
    point["ttft_p50_ms"] = _quantile_ms(0.5, start, end, TTFT)
    point["ttft_p95_ms"] = _quantile_ms(0.95, start, end, TTFT)
    point["e2e_p50_ms"] = _quantile_ms(0.5, start, end, E2E)
    point["e2e_p95_ms"] = _quantile_ms(0.95, start, end, E2E)
    return point


def ttft_totals(samples: Sequence[Sample], i: int) -> tuple[float, float] | None:
    start_sample = window_start(samples, i)
    end = samples[i].scrape
    if start_sample is None or end is None:
        return None
    d_sum = _delta(start_sample.scrape, end, f"{TTFT}_sum")
    d_count = _delta(start_sample.scrape, end, f"{TTFT}_count")
    if d_sum is None or d_count is None:
        return None
    return d_sum, d_count


def service_series(samples: Sequence[Sample], since: float) -> dict:
    timestamps: list[int] = []
    series: dict[str, list[float | None]] = {f: [] for f in SERIES_FIELDS}
    for i, sample in enumerate(samples):
        if sample.ts < since:
            continue
        timestamps.append(int(sample.ts))
        point = service_point(samples, i)
        for f in SERIES_FIELDS:
            series[f].append(point[f])
    return {"timestamps": timestamps, "series": series}
