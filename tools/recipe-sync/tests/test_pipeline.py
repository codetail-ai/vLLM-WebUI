import json
import shutil
from pathlib import Path

import jsonschema
import pytest
import yaml

from recipe_sync.exclude import StaleEntryError
from recipe_sync.msmeta import Probe
from recipe_sync.pipeline import run

FIXTURES = Path(__file__).parent / "fixtures"
REPO = FIXTURES / "repo"
SCHEMA = Path(__file__).resolve().parents[3] / "data" / "recipes" / "recipes-v2.schema.json"
COMMIT = "5b52d0867da7b7f06563456f20ef1b5281e3528f"

EXPECTED_KEPT = [
    ("google/gemma-4-12b-it", ["w4a16", "default"]),
    ("meta-llama/llama-3.1-8b-instruct", ["nvfp4", "default"]),
    ("openai/gpt-oss-20b", ["default"]),
    ("qwen/qwen3.5-27b", ["gptq_int4", "fp8", "default"]),
    ("qwen/qwen3.5-4b", ["default"]),
    ("testorg/hw-mixed", ["default", "intel_only", "sm_arch"]),
    ("testorg/nightly-model", ["explicit_false"]),
    ("testorg/no-version", ["default"]),
    ("testorg/version-mix", ["newer", "default"]),
]

EXPECTED_EXCLUSIONS = [
    ("models/PaddlePaddle/PaddleOCR-VL-1.6.yaml", "default", "non_chat", "keyword: ocr"),
    (
        "models/meta-llama/Llama-3.1-8B-Instruct.yaml",
        "nvidia_fp8",
        "manual",
        "fixture: manual exclusion",
    ),
    ("models/testorg/bad-syntax.yaml", None, "unparseable", None),
    ("models/testorg/base-model.yaml", "default", "base_model", "repo_id: TestOrg/Test-7B-Base"),
    ("models/testorg/broken.yaml", None, "unparseable", "model is not a mapping"),
    ("models/testorg/hw-mixed.yaml", "mi355x_only", "non_nvidia", "supported_hardware: mi355x"),
    (
        "models/testorg/hw-mixed.yaml",
        "unknown_hw",
        "non_nvidia",
        "supported_hardware: mystery_npu",
    ),
    ("models/testorg/nightly-model.yaml", "default", "nightly", "nightly_required: true (model)"),
    ("models/testorg/version-mix.yaml", "bad_env", "unparseable", ("prefix", "extra_env/FOO: ")),
    (
        "models/testorg/version-mix.yaml",
        "floaty",
        "unparseable",
        ("prefix", "min_vllm_version: "),
    ),
    (
        "models/testorg/version-mix.yaml",
        "nightly_v",
        "nightly",
        "min_vllm_version: nightly (variant)",
    ),
    ("models/testorg/version-mix.yaml", "rc", "unparseable", ("prefix", "min_vllm_version: ")),
]


class RecordingProbe:
    def __init__(self, outcome=Probe.FOUND):
        self.calls: list[str] = []
        self.outcome = outcome

    def __call__(self, repo_id: str) -> Probe:
        self.calls.append(repo_id)
        return self.outcome


class RecordingReleased:
    def __init__(self, date="2025-04-28"):
        self.calls: list[str] = []
        self.date = date

    def __call__(self, hf_id: str) -> str | None:
        self.calls.append(hf_id)
        return self.date


def run_fixture(tmp_path, **overrides):
    ms_meta = tmp_path / "ms-meta.yaml"
    if not ms_meta.exists():
        shutil.copy(FIXTURES / "ms-meta.yaml", ms_meta)
    kwargs = {
        "source_dir": REPO,
        "output": tmp_path / "out.json",
        "schema_path": SCHEMA,
        "exclude_file": FIXTURES / "exclude-test.yaml",
        "ms_meta_file": ms_meta,
        "exclusions_file": tmp_path / "exclusions.yaml",
        "repo": "vllm-project/recipes",
        "commit": COMMIT,
        "today": "2026-11-15",
        "refresh_ms": False,
        "allow_removals": False,
        "probe": RecordingProbe(),
        "released": RecordingReleased(),
        "thinking": lambda model_id: model_id != "Qwen/Qwen3.5-4B",
    }
    kwargs.update(overrides)
    return kwargs, run(**kwargs)


def _variant(snapshot, recipe_id, name):
    recipe = next(r for r in snapshot["recipes"] if r["id"] == recipe_id)
    return next(v for v in recipe["variants"] if v["name"] == name)


def _recipe(snapshot, recipe_id):
    return next(r for r in snapshot["recipes"] if r["id"] == recipe_id)


def _write_gone_snapshot(path):
    snap = {"recipes": [{"id": "testorg/gone", "variants": [{"name": "default"}]}]}
    path.write_text(json.dumps(snap), encoding="utf-8")


def test_kept_recipes_and_variants(tmp_path):
    _, result = run_fixture(tmp_path)
    kept = [(r["id"], [v["name"] for v in r["variants"]]) for r in result.snapshot["recipes"]]
    assert kept == EXPECTED_KEPT


def test_exclusions_file_matches_expected(tmp_path):
    kwargs, _ = run_fixture(tmp_path)
    data = yaml.safe_load(kwargs["exclusions_file"].read_text(encoding="utf-8"))
    assert data["commit"] == COMMIT
    rows = data["exclusions"]
    assert [(r["path"], r.get("variant"), r["reason"]) for r in rows] == [
        (p, v, reason) for p, v, reason, _ in EXPECTED_EXCLUSIONS
    ]
    for row, (_, _, _, evidence) in zip(rows, EXPECTED_EXCLUSIONS, strict=True):
        if evidence is None:
            assert "/tmp" not in row["evidence"] and row["evidence"]
        elif isinstance(evidence, tuple):
            assert row["evidence"].startswith(evidence[1]), row
        else:
            assert row["evidence"] == evidence, row


def test_task_mismatch_not_in_exclusions(tmp_path):
    kwargs, result = run_fixture(tmp_path)
    assert [p for p, _ in result.task_mismatches] == [
        "models/testorg/embedder.yaml",
        "models/testorg/omni-audio.yaml",
    ]
    text = kwargs["exclusions_file"].read_text(encoding="utf-8")
    assert "embedder.yaml" not in text
    assert "omni-audio.yaml" not in text


def test_variant_fields_in_snapshot(tmp_path):
    _, result = run_fixture(tmp_path)
    snap = result.snapshot
    newer = _variant(snap, "testorg/version-mix", "newer")
    assert newer["min_vllm_version"] == "0.19.1"
    assert newer["extra_env"] == {"VLLM_USE_FLASHINFER_MOE_FP4": "1"}
    assert _recipe(snap, "testorg/version-mix")["min_vllm_version"] == "0.17.0"
    assert _recipe(snap, "testorg/no-version")["min_vllm_version"] is None
    assert _variant(snap, "testorg/no-version", "default")["min_vllm_version"] is None


def test_thinking_default_in_snapshot(tmp_path):
    _, result = run_fixture(tmp_path)
    snap = result.snapshot
    assert _variant(snap, "qwen/qwen3.5-4b", "default")["thinking_default"] is False
    assert _variant(snap, "qwen/qwen3.5-27b", "fp8")["thinking_default"] is True
    assert _variant(snap, "google/gemma-4-12b-it", "default")["thinking_default"] is None


def test_modelscope_cache_and_probe(tmp_path):
    probe = RecordingProbe()
    kwargs, result = run_fixture(tmp_path, probe=probe)
    assert probe.calls == ["TestOrg/No-Version"]
    snap = result.snapshot
    llama = _variant(snap, "meta-llama/llama-3.1-8b-instruct", "default")
    assert llama["modelscope_id"] == "LLM-Research/Meta-Llama-3.1-8B-Instruct"
    assert _variant(snap, "qwen/qwen3.5-27b", "gptq_int4")["modelscope_id"] == (
        "Qwen/Qwen3.5-27B-GPTQ-Int4"
    )
    assert _variant(snap, "qwen/qwen3.5-27b", "fp8")["modelscope_id"] is None
    saved = yaml.safe_load(kwargs["ms_meta_file"].read_text(encoding="utf-8"))["entries"]
    assert saved["TestOrg/No-Version"]["checked_at"] == "2026-11-15"
    assert "TestOrg/Stale-Normal" not in saved
    assert "TestOrg/Stale-Manual" in saved
    assert len([a for a in result.ms.attention if "TestOrg/Stale-Manual" in a]) == 1


def test_gate_blocks_on_removed_pair(tmp_path):
    output = tmp_path / "out.json"
    _write_gone_snapshot(output)
    before = output.read_bytes()
    kwargs, result = run_fixture(tmp_path)
    assert result.blocked is True
    assert result.diff.removed == [("testorg/gone", "default")]
    assert output.read_bytes() == before
    assert kwargs["exclusions_file"].exists()
    saved = yaml.safe_load(kwargs["ms_meta_file"].read_text(encoding="utf-8"))["entries"]
    assert "TestOrg/No-Version" in saved


def test_gate_reads_v1_snapshot(tmp_path):
    output = tmp_path / "out.json"
    v1 = {
        "schema_version": 1,
        "recipes": [
            {
                "id": "qwen/qwen3.5-4b",
                "modelscope_id": "Qwen/Qwen3.5-4B",
                "variants": [{"name": "default"}],
            }
        ],
    }
    output.write_text(json.dumps(v1), encoding="utf-8")
    _, result = run_fixture(tmp_path)
    assert result.blocked is False
    assert json.loads(output.read_text(encoding="utf-8"))["schema_version"] == 2


def test_allow_removals_writes(tmp_path):
    output = tmp_path / "out.json"
    _write_gone_snapshot(output)
    _, result = run_fixture(tmp_path, allow_removals=True)
    assert result.blocked is False
    assert result.diff.removed == [("testorg/gone", "default")]
    assert json.loads(output.read_text(encoding="utf-8")) == result.snapshot


def test_first_run_adds_without_blocking(tmp_path):
    _, result = run_fixture(tmp_path)
    assert len(result.diff.added) == 16
    assert result.blocked is False


def test_stale_exclude_writes_nothing(tmp_path):
    stale = tmp_path / "exclude.yaml"
    stale.write_text(
        "exclude:\n  - path: models/gone/Gone.yaml\n    reason: gone\n", encoding="utf-8"
    )
    ms_meta = tmp_path / "ms-meta.yaml"
    shutil.copy(FIXTURES / "ms-meta.yaml", ms_meta)
    before = ms_meta.read_bytes()
    with pytest.raises(StaleEntryError):
        run_fixture(tmp_path, exclude_file=stale)
    assert ms_meta.read_bytes() == before
    assert not (tmp_path / "exclusions.yaml").exists()
    assert not (tmp_path / "out.json").exists()


def test_schema_failure_saves_ms_meta_only(tmp_path):
    with pytest.raises(jsonschema.ValidationError):
        run_fixture(tmp_path, commit="not-a-sha")
    saved = yaml.safe_load((tmp_path / "ms-meta.yaml").read_text(encoding="utf-8"))["entries"]
    assert "TestOrg/No-Version" in saved
    assert not (tmp_path / "exclusions.yaml").exists()
    assert not (tmp_path / "out.json").exists()


def test_rerun_is_byte_identical(tmp_path):
    kwargs, _ = run_fixture(tmp_path)
    files = [kwargs["output"], kwargs["exclusions_file"], kwargs["ms_meta_file"]]
    first = [f.read_bytes() for f in files]
    probe = RecordingProbe()
    released = RecordingReleased()
    run_fixture(tmp_path, probe=probe, released=released)
    assert [f.read_bytes() for f in files] == first
    assert probe.calls == []
    assert released.calls == []


def test_released_at_refetched_on_refresh_and_kept_when_fetch_fails(tmp_path):
    released = RecordingReleased()
    _, result = run_fixture(tmp_path, released=released)
    assert "Qwen/Qwen3.5-4B" in released.calls
    assert {r["released_at"] for r in result.snapshot["recipes"]} == {"2025-04-28"}

    missing = RecordingReleased(date=None)
    _, result = run_fixture(tmp_path, released=missing, refresh_ms=True)
    assert len(missing.calls) == len(result.snapshot["recipes"])
    assert {r["released_at"] for r in result.snapshot["recipes"]} == {"2025-04-28"}


def test_outputs_identical_from_two_source_copies(tmp_path):
    outputs = []
    for name in ("a", "b"):
        work = tmp_path / name
        shutil.copytree(REPO, work / "repo")
        kwargs, _ = run_fixture(work, source_dir=work / "repo")
        outputs.append(kwargs["exclusions_file"].read_bytes())
    assert outputs[0] == outputs[1]
    assert str(tmp_path) not in outputs[0].decode("utf-8")


def test_recipe_level_fields(tmp_path):
    _, result = run_fixture(tmp_path)
    qwen = {k: v for k, v in _recipe(result.snapshot, "qwen/qwen3.5-4b").items() if k != "variants"}
    assert {k: qwen[k] for k in qwen if k != "features"} == {
        "id": "qwen/qwen3.5-4b",
        "title": "Qwen3.5-4B",
        "provider": "Qwen",
        "description": (
            "Qwen3.5 compact dense multimodal model (4B) — fits on 16 GB consumer GPUs"
            " with full 262K context or one Xeon 6 NUMA node"
        ),
        "source_url": "https://recipes.vllm.ai/Qwen/Qwen3.5-4B",
        "hf_id": "Qwen/Qwen3.5-4B",
        "architecture": "dense",
        "parameter_count": "4B",
        "active_parameters": "4B",
        "context_length": 262144,
        "min_vllm_version": "0.17.0",
        "tasks": ["multimodal", "text"],
        "difficulty": "beginner",
        "base_args": ["--trust-remote-code"],
        "base_env": {},
        "released_at": "2025-04-28",
    }
    assert list(qwen["features"]) == ["tool_calling", "reasoning", "spec_decoding", "text_only"]
    assert qwen["features"]["reasoning"] == {
        "description": "Enable chain-of-thought reasoning with Qwen3 parser",
        "args": ["--reasoning-parser", "qwen3"],
    }
    defaults = _recipe(result.snapshot, "testorg/no-version")
    assert defaults["active_parameters"] == "7B"
    assert defaults["difficulty"] == "intermediate"
    assert defaults["base_args"] == []
    assert defaults["base_env"] == {}
    assert defaults["features"] == {}


def test_recipe_level_failure_marks_every_kept_variant(tmp_path):
    repo = tmp_path / "repo"
    shutil.copytree(REPO, repo)
    (repo / "models" / "testorg" / "no-arch.yaml").write_text(
        "meta:\n  title: No-Arch\n  provider: TestOrg\n  tasks: [text]\n"
        "model:\n  model_id: TestOrg/No-Arch\n  parameter_count: 7B\n  context_length: 4096\n"
        "variants:\n  default:\n    precision: bf16\n    vram_minimum_gb: 16\n"
        "  fp8:\n    model_id: TestOrg/No-Arch-FP8\n    precision: fp8\n    vram_minimum_gb: 8\n",
        encoding="utf-8",
    )
    kwargs, result = run_fixture(tmp_path, source_dir=repo)
    assert all(r["id"] != "testorg/no-arch" for r in result.snapshot["recipes"])
    rows = yaml.safe_load(kwargs["exclusions_file"].read_text(encoding="utf-8"))["exclusions"]
    hits = [r for r in rows if r["path"] == "models/testorg/no-arch.yaml"]
    assert [(r["variant"], r["repo_id"], r["reason"]) for r in hits] == [
        ("default", "TestOrg/No-Arch", "unparseable"),
        ("fp8", "TestOrg/No-Arch-FP8", "unparseable"),
    ]
    assert all("architecture" in r["evidence"] for r in hits)
