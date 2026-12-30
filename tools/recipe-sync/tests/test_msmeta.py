import datetime
import http.client
import threading

import pytest
import yaml

from recipe_sync.msmeta import (
    MsEntry,
    Probe,
    load_ms_meta,
    probe_modelscope,
    resolve_modelscope,
    save_ms_meta,
)

TODAY = "2026-11-15"
OLD = "2026-01-01"


def _no_probe(_repo_id):
    pytest.fail("probe should not be called")


def test_probe_found_hits_api_url():
    urls = []

    def fake_get(url, headers):
        urls.append(url)
        return 200, b"{}"

    assert probe_modelscope("Qwen/Qwen3-32B-FP8", fake_get) is Probe.FOUND
    assert urls == ["https://www.modelscope.cn/api/v1/models/Qwen/Qwen3-32B-FP8"]


def test_probe_missing():
    assert probe_modelscope("a/b", lambda u, h: (404, b"")) is Probe.MISSING


@pytest.mark.parametrize("status", [500, 429])
def test_probe_error_statuses(status):
    assert probe_modelscope("a/b", lambda u, h: (status, b"")) is Probe.ERROR


def test_probe_network_error():
    def boom(url, headers):
        raise OSError("down")

    assert probe_modelscope("a/b", boom) is Probe.ERROR


def test_probe_http_exception():
    def boom(url, headers):
        raise http.client.IncompleteRead(b"")

    assert probe_modelscope("a/b", boom) is Probe.ERROR


def _sample():
    return {
        "Qwen/Qwen3-32B-FP8": MsEntry(repo_id="Qwen/Qwen3-32B-FP8", checked_at="2026-11-14"),
        "nvidia/X": MsEntry(missing=True, checked_at="2026-11-14"),
        "meta-llama/L": MsEntry(repo_id="LLM-Research/L", manual=True),
    }


def test_save_load_roundtrip(tmp_path):
    path = tmp_path / "ms-meta.yaml"
    save_ms_meta(path, _sample())
    assert path.read_text(encoding="utf-8").startswith("# ModelScope mapping cache")
    assert load_ms_meta(path) == _sample()


def test_save_sorted_and_stable(tmp_path):
    path = tmp_path / "ms-meta.yaml"
    entries = dict(reversed(list(_sample().items())))
    save_ms_meta(path, entries)
    first = path.read_bytes()
    assert list(yaml.safe_load(first)["entries"]) == sorted(entries)
    save_ms_meta(path, entries)
    assert path.read_bytes() == first


def test_load_unquoted_date(tmp_path):
    path = tmp_path / "m.yaml"
    path.write_text("entries:\n  a/b:\n    repo_id: a/b\n    checked_at: 2026-11-14\n")
    raw = yaml.safe_load(path.read_text())["entries"]["a/b"]["checked_at"]
    assert isinstance(raw, datetime.date)
    assert load_ms_meta(path)["a/b"].checked_at == "2026-11-14"


def test_load_missing_file(tmp_path):
    assert load_ms_meta(tmp_path / "nope.yaml") == {}


@pytest.mark.parametrize(
    "row",
    ["manual: true", "repo_id: a/b\n    missing: true", "checked_at: '2026-01-01'"],
)
def test_load_rejects_bad_rows(tmp_path, row):
    path = tmp_path / "m.yaml"
    path.write_text(f"entries:\n  a/b:\n    {row}\n")
    with pytest.raises(ValueError):
        load_ms_meta(path)


def _found(key, date=OLD):
    return {key: MsEntry(repo_id=key, checked_at=date)}


def test_new_row_found():
    r = resolve_modelscope({}, ["a/b"], refresh=False, probe=lambda i: Probe.FOUND, today=TODAY)
    assert r.mapping == {"a/b": "a/b"}
    assert r.entries == {"a/b": MsEntry(repo_id="a/b", checked_at=TODAY)}
    assert r.probed == 1


def test_new_row_missing():
    r = resolve_modelscope({}, ["a/b"], refresh=False, probe=lambda i: Probe.MISSING, today=TODAY)
    assert r.mapping == {"a/b": None}
    assert r.entries == {"a/b": MsEntry(missing=True, checked_at=TODAY)}


def test_cached_row_not_probed():
    cache = _found("a/b")
    r = resolve_modelscope(cache, ["a/b"], refresh=False, probe=_no_probe, today=TODAY)
    assert r.mapping == {"a/b": "a/b"}
    assert r.entries == cache
    assert r.probed == 0


def test_cached_missing_not_probed():
    cache = {"a/b": MsEntry(missing=True, checked_at=OLD)}
    r = resolve_modelscope(cache, ["a/b"], refresh=False, probe=_no_probe, today=TODAY)
    assert r.mapping == {"a/b": None}
    assert r.entries == cache


def test_refresh_overwrites_normal_row():
    r = resolve_modelscope(
        _found("a/b"), ["a/b"], refresh=True, probe=lambda i: Probe.MISSING, today=TODAY
    )
    assert r.mapping == {"a/b": None}
    assert r.entries == {"a/b": MsEntry(missing=True, checked_at=TODAY)}


MANUAL = {"m/x": MsEntry(repo_id="Other/x", manual=True)}


def test_manual_row_no_refresh():
    r = resolve_modelscope(MANUAL, ["m/x"], refresh=False, probe=_no_probe, today=TODAY)
    assert r.mapping == {"m/x": "Other/x"}
    assert r.entries == MANUAL


def test_manual_refresh_found():
    seen = []

    def probe(i):
        seen.append(i)
        return Probe.FOUND

    r = resolve_modelscope(MANUAL, ["m/x"], refresh=True, probe=probe, today=TODAY)
    assert seen == ["Other/x"]
    assert r.mapping == {"m/x": "Other/x"}
    assert r.entries == MANUAL


def test_manual_refresh_missing():
    r = resolve_modelscope(
        MANUAL, ["m/x"], refresh=True, probe=lambda i: Probe.MISSING, today=TODAY
    )
    assert r.mapping == {"m/x": None}
    assert r.entries == MANUAL
    assert r.attention == ["manual row m/x -> Other/x returned 404; modelscope_id=null this run"]


def test_error_keeps_cached_value():
    cache = _found("a/b")
    r = resolve_modelscope(cache, ["a/b"], refresh=True, probe=lambda i: Probe.ERROR, today=TODAY)
    assert r.mapping == {"a/b": "a/b"}
    assert r.entries == cache
    assert r.warnings == ["ModelScope probe failed for a/b; using cached value"]


def test_error_without_cache():
    r = resolve_modelscope({}, ["a/b"], refresh=False, probe=lambda i: Probe.ERROR, today=TODAY)
    assert r.mapping == {"a/b": None}
    assert "a/b" not in r.entries
    assert r.warnings == ["ModelScope probe failed for a/b; modelscope_id=null this run"]


def test_error_on_manual_refresh():
    r = resolve_modelscope(MANUAL, ["m/x"], refresh=True, probe=lambda i: Probe.ERROR, today=TODAY)
    assert r.mapping == {"m/x": "Other/x"}
    assert r.entries == MANUAL
    assert len(r.warnings) == 1


def test_prune_unreferenced():
    cache = {**_found("old/n"), **MANUAL}
    r = resolve_modelscope(cache, [], refresh=False, probe=_no_probe, today=TODAY)
    assert r.entries == MANUAL
    assert r.attention == ["manual row m/x is not referenced by any kept variant"]


def test_duplicate_ids_probed_once():
    calls = []

    def probe(i):
        calls.append(i)
        return Probe.FOUND

    r = resolve_modelscope({}, ["b/b", "a/a", "b/b"], refresh=False, probe=probe, today=TODAY)
    assert sorted(calls) == ["a/a", "b/b"]
    assert r.probed == 2


def test_probes_run_concurrently_with_deterministic_result():
    barrier = threading.Barrier(2, timeout=5)
    outcomes = {"a/a": Probe.FOUND, "b/b": Probe.ERROR}

    def probe(repo_id):
        barrier.wait()
        return outcomes[repo_id]

    r = resolve_modelscope({}, ["b/b", "a/a"], refresh=False, probe=probe, today=TODAY)
    assert r.mapping == {"a/a": "a/a", "b/b": None}
    assert r.warnings == ["ModelScope probe failed for b/b; modelscope_id=null this run"]
    assert r.probed == 2
