import pytest

from recipe_sync.exclude import (
    ExcludeEntry,
    StaleEntryError,
    check_exclude_fresh,
    load_exclude,
    manual_reason,
)


def _write(tmp_path, text):
    path = tmp_path / "exclude.yaml"
    path.write_text(text, encoding="utf-8")
    return path


def test_load_exclude_reads_rows(tmp_path):
    path = _write(
        tmp_path,
        "exclude:\n"
        "  - path: models/a.yaml\n"
        "    reason: r1\n"
        "  - path: models/b.yaml\n"
        "    variant: fp8\n"
        "    reason: r2\n",
    )
    assert load_exclude(path) == [
        ExcludeEntry("models/a.yaml", None, "r1"),
        ExcludeEntry("models/b.yaml", "fp8", "r2"),
    ]


def test_load_exclude_empty_file(tmp_path):
    assert load_exclude(_write(tmp_path, "")) == []


def test_load_exclude_rejects_row_without_reason(tmp_path):
    path = _write(tmp_path, "exclude:\n  - path: models/a.yaml\n")
    with pytest.raises(ValueError, match="reason"):
        load_exclude(path)


def test_manual_reason_matching():
    entries = [
        ExcludeEntry("models/a.yaml", None, "whole"),
        ExcludeEntry("models/b.yaml", "fp8", "only-fp8"),
    ]
    assert manual_reason(entries, "models/a.yaml", "bf16") == "whole"
    assert manual_reason(entries, "models/a.yaml", "fp8") == "whole"
    assert manual_reason(entries, "models/b.yaml", "fp8") == "only-fp8"
    assert manual_reason(entries, "models/b.yaml", "bf16") is None
    assert manual_reason(entries, "models/c.yaml", "fp8") is None


def test_check_fresh_passes():
    entries = [
        ExcludeEntry("models/a.yaml", None, "r1"),
        ExcludeEntry("models/b.yaml", "fp8", "r2"),
    ]
    check_exclude_fresh(entries, {"models/a.yaml": {"bf16"}, "models/b.yaml": {"fp8", "bf16"}})


def test_check_fresh_missing_path():
    entries = [ExcludeEntry("models/gone.yaml", None, "r1")]
    with pytest.raises(StaleEntryError, match="models/gone.yaml"):
        check_exclude_fresh(entries, {"models/a.yaml": {"bf16"}})


def test_check_fresh_missing_variant():
    entries = [ExcludeEntry("models/b.yaml", "fp8", "r2")]
    with pytest.raises(StaleEntryError, match="models/b.yaml#fp8"):
        check_exclude_fresh(entries, {"models/b.yaml": {"bf16"}})


def test_check_fresh_unparseable_recipe():
    entries = [
        ExcludeEntry("models/b.yaml", "fp8", "variant-row"),
        ExcludeEntry("models/b.yaml", None, "recipe-row"),
    ]
    with pytest.raises(StaleEntryError) as exc:
        check_exclude_fresh(entries, {"models/b.yaml": None})
    assert str(exc.value) == "exclude.yaml entries no longer exist upstream: models/b.yaml#fp8"
