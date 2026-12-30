from pathlib import Path

import pytest

from recipe_sync.parse import iter_model_yamls, load_recipe_yaml

REPO = Path(__file__).parent / "fixtures" / "repo"


def test_iter_model_yamls_sorted_and_complete():
    paths = iter_model_yamls(REPO)
    rels = [str(p.relative_to(REPO)) for p in paths]
    assert rels == sorted(rels)
    assert len(rels) == 15
    assert "models/Qwen/Qwen3.5-27B.yaml" in rels


def test_load_recipe_yaml_returns_mapping():
    raw = load_recipe_yaml(REPO / "models" / "Qwen" / "Qwen3.5-27B.yaml")
    assert raw["meta"]["title"] == "Qwen3.5-27B"
    assert raw["model"]["model_id"] == "Qwen/Qwen3.5-27B"
    assert "variants" in raw


def test_load_recipe_yaml_rejects_non_mapping(tmp_path):
    bad = tmp_path / "bad.yaml"
    bad.write_text("- just\n- a list\n", encoding="utf-8")
    with pytest.raises(ValueError, match="not a YAML mapping"):
        load_recipe_yaml(bad)
