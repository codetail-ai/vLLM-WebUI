from pathlib import Path

from test_pipeline import _write_gone_snapshot, run_fixture

from recipe_sync.summary import format_summary


def test_summary_lists_sections(tmp_path):
    _, result = run_fixture(tmp_path)
    text = format_summary(
        result,
        commit_line="5b52d08 (pinned)",
        output=Path("out.json"),
        exclusions_file=Path("x/ex.yaml"),
    )
    assert "upstream commit: 5b52d08 (pinned)" in text
    assert "wrote 9 recipes / 16 variants -> out.json" in text
    assert "excluded variants: 12" in text
    assert (
        "  [non_nvidia] models/testorg/hw-mixed.yaml#mi355x_only: supported_hardware: mi355x"
        in text
    )
    assert "  [unparseable] models/testorg/broken.yaml: model is not a mapping" in text
    assert "task mismatch: 2 recipes" in text
    assert "modelscope: " in text
    assert "needs attention:" in text
    assert "TestOrg/Stale-Manual" in text


def test_summary_blocked(tmp_path):
    _write_gone_snapshot(tmp_path / "out.json")
    _, result = run_fixture(tmp_path)
    text = format_summary(
        result,
        commit_line="5b52d08 (pinned)",
        output=tmp_path / "out.json",
        exclusions_file=Path("x/ex.yaml"),
    )
    assert "snapshot NOT written" in text
    assert "removals blocked" in text
    assert "see x/ex.yaml;" in text
    assert "rerun the same command with --allow-removals added to accept" in text
    assert "  - testorg/gone#default" in text
