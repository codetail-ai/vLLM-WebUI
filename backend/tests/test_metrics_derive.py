import math

import pytest

from app.metrics.derive import Sample, histogram_quantile, service_point, service_series
from app.metrics.prometheus import Scrape

TTFT = "vllm:time_to_first_token_seconds"
E2E = "vllm:e2e_request_latency_seconds"


def scrape(gen=0.0, prompt=0.0, success=0.0, ttft=None, e2e=None, waiting=0.0,
           running=0.0, kv=None, kv_legacy=None):
    values = {
        "vllm:generation_tokens_total": gen,
        "vllm:prompt_tokens_total": prompt,
        "vllm:request_success_total": success,
        "vllm:num_requests_waiting": waiting,
        "vllm:num_requests_running": running,
    }
    if kv is not None:
        values["vllm:kv_cache_usage_perc"] = kv
    if kv_legacy is not None:
        values["vllm:gpu_cache_usage_perc"] = kv_legacy
    buckets = {}
    for name, hist in ((TTFT, ttft), (E2E, e2e)):
        if hist is not None:
            buckets[name] = hist["buckets"]
            values[f"{name}_sum"] = hist["sum"]
            values[f"{name}_count"] = hist["buckets"][math.inf]
    return Scrape(values=values, buckets=buckets)


def test_rates_over_window():
    samples = [
        Sample(0, scrape(gen=100, prompt=50, success=1)),
        Sample(15, scrape(gen=400, prompt=200, success=4)),
        Sample(30, scrape(gen=700, prompt=350, success=7)),
    ]
    point = service_point(samples, 2)
    assert point["output_tps"] == pytest.approx(20.0)
    assert point["input_tps"] == pytest.approx(10.0)
    assert point["rps"] == pytest.approx(0.2)


def test_window_is_capped_at_two_minutes():
    samples = [Sample(0, scrape(gen=0))] + [
        Sample(t, scrape(gen=1000 + t * 10)) for t in range(15, 300, 15)
    ]
    assert service_point(samples, len(samples) - 1)["output_tps"] == pytest.approx(10.0)


def test_single_sample_has_gauges_but_no_rates():
    point = service_point([Sample(0, scrape(waiting=2, running=3, kv=0.25))], 0)
    assert point["waiting"] == 2
    assert point["running"] == 3
    assert point["kv_cache_pct"] == pytest.approx(25.0)
    assert point["output_tps"] is None
    assert point["ttft_p95_ms"] is None


def test_legacy_kv_cache_name():
    point = service_point([Sample(0, scrape(kv_legacy=0.5))], 0)
    assert point["kv_cache_pct"] == pytest.approx(50.0)


def test_failed_scrape_is_a_gap_not_zero():
    samples = [
        Sample(0, scrape(gen=100)),
        Sample(15, None),
        Sample(30, scrape(gen=400)),
    ]
    assert all(v is None for v in service_point(samples, 1).values())
    assert service_point(samples, 2)["output_tps"] is None


def test_counter_reset_is_a_gap():
    samples = [Sample(0, scrape(gen=5000)), Sample(15, scrape(gen=30))]
    assert service_point(samples, 1)["output_tps"] is None


def test_ttft_quantiles_from_bucket_deltas():
    before = {"buckets": {0.1: 0, 0.5: 0, 1.0: 0, math.inf: 0}, "sum": 0.0}
    after = {"buckets": {0.1: 4, 0.5: 10, 1.0: 10, math.inf: 10}, "sum": 2.0}
    samples = [Sample(0, scrape(ttft=before)), Sample(15, scrape(ttft=after))]
    point = service_point(samples, 1)
    assert point["ttft_p50_ms"] == pytest.approx((0.1 + 0.4 / 6) * 1000)
    assert point["ttft_p95_ms"] == pytest.approx((0.1 + 0.4 * 5.5 / 6) * 1000)


def test_quantile_without_new_requests_is_null():
    hist = {"buckets": {0.1: 3, math.inf: 3}, "sum": 0.2}
    samples = [Sample(0, scrape(ttft=hist)), Sample(15, scrape(ttft=hist))]
    assert service_point(samples, 1)["ttft_p95_ms"] is None


def test_quantile_in_inf_bucket_returns_highest_finite_bound():
    assert histogram_quantile(0.95, {0.5: 1, 2.0: 1, math.inf: 10}) == 2.0


def test_quantile_first_bucket_interpolates_from_zero():
    assert histogram_quantile(0.5, {1.0: 10, math.inf: 10}) == pytest.approx(0.5)


def test_series_columns_and_range():
    samples = [Sample(t, scrape(gen=t * 2)) for t in range(0, 61, 15)]
    samples[2] = Sample(30, None)
    out = service_series(samples, since=15)
    assert out["timestamps"] == [15, 30, 45, 60]
    series = out["series"]
    assert set(series) == {
        "input_tps", "output_tps", "ttft_p50_ms", "ttft_p95_ms",
        "e2e_p50_ms", "e2e_p95_ms", "waiting", "running", "kv_cache_pct",
    }
    assert series["output_tps"] == [pytest.approx(2.0), None, None, pytest.approx(2.0)]
    assert all(len(col) == 4 for col in series.values())
