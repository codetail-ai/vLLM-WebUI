import json

from recipe_sync.released import existing_released, fetch_released_at, resolve_released


def _get(status, body):
    calls = []

    def http_get(url, headers):
        calls.append(url)
        return status, body

    http_get.calls = calls
    return http_get


def test_fetch_takes_date_of_created_at():
    http_get = _get(200, json.dumps({"createdAt": "2025-04-28T12:34:56.000Z"}).encode())
    assert fetch_released_at("Qwen/Qwen3-8B", http_get) == "2025-04-28"
    assert http_get.calls == ["https://huggingface.co/api/models/Qwen/Qwen3-8B"]


def test_fetch_failures_yield_none():
    assert fetch_released_at("a/b", _get(404, b"")) is None
    assert fetch_released_at("a/b", _get(200, b"not json")) is None
    assert fetch_released_at("a/b", _get(200, b"{}")) is None

    def broken(url, headers):
        raise OSError("network down")

    assert fetch_released_at("a/b", broken) is None


def test_existing_released_reads_snapshot(tmp_path):
    path = tmp_path / "out.json"
    assert existing_released(path) == {}
    path.write_text(json.dumps({"recipes": [
        {"id": "a/b", "released_at": "2025-01-02"},
        {"id": "c/d", "released_at": None},
        {"id": "e/f"},
    ]}), encoding="utf-8")
    assert existing_released(path) == {"a/b": "2025-01-02"}


def test_resolve_uses_cache_unless_refresh():
    calls = []

    def fetch(hf_id):
        calls.append(hf_id)
        return "2026-01-01"

    recipes = [{"id": "a/b", "hf_id": "A/B"}, {"id": "c/d", "hf_id": "C/D"}]
    resolve_released(recipes, {"a/b": "2025-01-02"}, refresh=False, fetch=fetch)
    assert calls == ["C/D"]
    assert [r["released_at"] for r in recipes] == ["2025-01-02", "2026-01-01"]

    calls.clear()
    resolve_released(recipes, {"a/b": "2025-01-02"}, refresh=True, fetch=fetch)
    assert sorted(calls) == ["A/B", "C/D"]
    assert recipes[0]["released_at"] == "2026-01-01"


def test_failed_refresh_keeps_cached_date():
    recipes = [{"id": "a/b", "hf_id": "A/B"}, {"id": "c/d", "hf_id": "C/D"}]
    resolve_released(recipes, {"a/b": "2025-01-02"}, refresh=True, fetch=lambda _: None)
    assert [r["released_at"] for r in recipes] == ["2025-01-02", None]
