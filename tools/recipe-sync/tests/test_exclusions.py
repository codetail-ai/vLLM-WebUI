import yaml

from recipe_sync.exclusions import Exclusion, write_exclusions

COMMIT = "a" * 40


def _records():
    return [
        Exclusion("models/B/B.yaml", "v2", "B/B", "base_model", "repo_id: B/B"),
        Exclusion("models/C/C.yaml", None, None, "unparseable", "bad yaml"),
        Exclusion("models/A/A.yaml", "v1", "A/A", "nightly", "nightly_required: true (model)"),
    ]


def test_write_exclusions_sorted_and_shaped(tmp_path):
    out = tmp_path / "exclusions.yaml"
    write_exclusions(out, COMMIT, _records())
    data = yaml.safe_load(out.read_text(encoding="utf-8"))
    assert data["commit"] == COMMIT
    assert [e["path"] for e in data["exclusions"]] == [
        "models/A/A.yaml",
        "models/B/B.yaml",
        "models/C/C.yaml",
    ]
    recipe_level = data["exclusions"][2]
    assert "variant" not in recipe_level
    assert "repo_id" not in recipe_level
    assert list(data["exclusions"][0]) == ["path", "variant", "repo_id", "reason", "evidence"]


def test_write_exclusions_header_and_stable_bytes(tmp_path):
    a, b = tmp_path / "a.yaml", tmp_path / "b.yaml"
    write_exclusions(a, COMMIT, _records())
    write_exclusions(b, COMMIT, _records())
    lines = a.read_text(encoding="utf-8").splitlines()
    assert lines[0].startswith("# ")
    assert lines[1].startswith("# ")
    assert a.read_bytes() == b.read_bytes()
