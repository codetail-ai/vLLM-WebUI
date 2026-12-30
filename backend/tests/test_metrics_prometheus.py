import math

from app.metrics.prometheus import parse_metrics

SAMPLE = """\
# HELP vllm:num_requests_running Number of requests in model execution batches.
# TYPE vllm:num_requests_running gauge
vllm:num_requests_running{engine="0",model_name="qwen"} 3.0
# TYPE vllm:num_requests_waiting gauge
vllm:num_requests_waiting{engine="0",model_name="qwen"} 1.0
# TYPE vllm:kv_cache_usage_perc gauge
vllm:kv_cache_usage_perc{engine="0",model_name="qwen"} 0.42
# TYPE vllm:prompt_tokens_total counter
vllm:prompt_tokens_total{engine="0",model_name="qwen"} 1200.0
vllm:prompt_tokens_created{engine="0",model_name="qwen"} 1.7e9
# TYPE vllm:generation_tokens_total counter
vllm:generation_tokens_total{engine="0",model_name="qwen"} 3400.0
# TYPE vllm:request_success_total counter
vllm:request_success_total{engine="0",finished_reason="stop",model_name="qwen"} 10.0
vllm:request_success_total{engine="0",finished_reason="length",model_name="qwen"} 2.0
# TYPE vllm:time_to_first_token_seconds histogram
vllm:time_to_first_token_seconds_bucket{engine="0",le="0.1",model_name="qwen"} 4.0
vllm:time_to_first_token_seconds_bucket{engine="0",le="0.5",model_name="qwen"} 10.0
vllm:time_to_first_token_seconds_bucket{engine="0",le="+Inf",model_name="qwen"} 12.0
vllm:time_to_first_token_seconds_count{engine="0",model_name="qwen"} 12.0
vllm:time_to_first_token_seconds_sum{engine="0",model_name="qwen"} 3.6
# TYPE python_gc_objects_collected_total counter
python_gc_objects_collected_total{generation="0"} 5432.0
vllm:cache_config_info{block_size="16",cache_dtype="auto"} 1.0
"""


def test_keeps_only_needed_metrics_and_sums_label_sets():
    scrape = parse_metrics(SAMPLE)
    assert scrape.values["vllm:num_requests_running"] == 3.0
    assert scrape.values["vllm:num_requests_waiting"] == 1.0
    assert scrape.values["vllm:kv_cache_usage_perc"] == 0.42
    assert scrape.values["vllm:prompt_tokens_total"] == 1200.0
    assert scrape.values["vllm:generation_tokens_total"] == 3400.0
    assert scrape.values["vllm:request_success_total"] == 12.0
    assert scrape.values["vllm:time_to_first_token_seconds_count"] == 12.0
    assert scrape.values["vllm:time_to_first_token_seconds_sum"] == 3.6
    assert "python_gc_objects_collected_total" not in scrape.values
    assert "vllm:prompt_tokens_created" not in scrape.values
    assert "vllm:cache_config_info" not in scrape.values


def test_histogram_buckets_keyed_by_le():
    buckets = parse_metrics(SAMPLE).buckets["vllm:time_to_first_token_seconds"]
    assert buckets == {0.1: 4.0, 0.5: 10.0, math.inf: 12.0}


def test_legacy_gpu_cache_name_accepted():
    scrape = parse_metrics('vllm:gpu_cache_usage_perc{model_name="m"} 0.5\n')
    assert scrape.values["vllm:gpu_cache_usage_perc"] == 0.5


def test_kv_cache_takes_max_across_engines_not_sum():
    text = (
        'vllm:kv_cache_usage_perc{engine="0"} 0.3\n'
        'vllm:kv_cache_usage_perc{engine="1"} 0.6\n'
    )
    assert parse_metrics(text).values["vllm:kv_cache_usage_perc"] == 0.6


def test_label_values_with_spaces_braces_and_timestamps():
    text = 'vllm:num_requests_waiting{model_name="a b}{c"} 2 1700000000000\n'
    assert parse_metrics(text).values["vllm:num_requests_waiting"] == 2.0


def test_garbage_lines_are_ignored():
    text = "not a metric line\nvllm:num_requests_running{\nvllm:num_requests_running 1\n"
    assert parse_metrics(text).values == {"vllm:num_requests_running": 1.0}
