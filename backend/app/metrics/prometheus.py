import math
import re
from dataclasses import dataclass, field

COUNTERS = (
    "vllm:generation_tokens_total",
    "vllm:prompt_tokens_total",
    "vllm:request_success_total",
)
KV_CACHE = ("vllm:kv_cache_usage_perc", "vllm:gpu_cache_usage_perc")
GAUGES = ("vllm:num_requests_waiting", "vllm:num_requests_running", *KV_CACHE)
HISTOGRAMS = ("vllm:time_to_first_token_seconds", "vllm:e2e_request_latency_seconds")

_VALUE_NAMES = frozenset(
    {*COUNTERS, *GAUGES}
    | {f"{h}_sum" for h in HISTOGRAMS}
    | {f"{h}_count" for h in HISTOGRAMS}
)
_BUCKET_NAMES = {f"{h}_bucket": h for h in HISTOGRAMS}

_LINE = re.compile(r"^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{.*\})?\s+(\S+)")
_LE = re.compile(r'le="([^"]*)"')


@dataclass(frozen=True)
class Scrape:
    values: dict[str, float] = field(default_factory=dict)
    buckets: dict[str, dict[float, float]] = field(default_factory=dict)


def parse_metrics(text: str) -> Scrape:
    scrape = Scrape()
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        match = _LINE.match(line)
        if match is None:
            continue
        name, labels, raw = match.groups()
        if name not in _VALUE_NAMES and name not in _BUCKET_NAMES:
            continue
        try:
            value = float(raw)
        except ValueError:
            continue
        if name in _BUCKET_NAMES:
            le = _LE.search(labels or "")
            if le is None:
                continue
            bound = math.inf if le.group(1) == "+Inf" else float(le.group(1))
            hist = scrape.buckets.setdefault(_BUCKET_NAMES[name], {})
            hist[bound] = hist.get(bound, 0.0) + value
        elif name in KV_CACHE:
            scrape.values[name] = max(scrape.values.get(name, value), value)
        else:
            scrape.values[name] = scrape.values.get(name, 0.0) + value
    return scrape
