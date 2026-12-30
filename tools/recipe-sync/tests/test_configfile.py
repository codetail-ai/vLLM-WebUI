from pathlib import Path

import pytest

from recipe_sync.configfile import load_config, write_commit


def test_load_config_ok(tmp_path: Path):
    path = tmp_path / "config.yaml"
    path.write_text("repo: o/r\ncommit: a\n", encoding="utf-8")
    cfg = load_config(path)
    assert cfg.repo == "o/r"
    assert cfg.commit == "a"


def test_load_config_missing_commit(tmp_path: Path):
    path = tmp_path / "config.yaml"
    path.write_text("repo: o/r\n", encoding="utf-8")
    with pytest.raises(ValueError, match="commit"):
        load_config(path)


def test_load_config_two_commit_lines(tmp_path: Path):
    path = tmp_path / "config.yaml"
    path.write_text("repo: o/r\ncommit: a\ncommit: b\n", encoding="utf-8")
    with pytest.raises(ValueError, match="commit:"):
        load_config(path)


def test_load_config_commented_commit_ignored(tmp_path: Path):
    path = tmp_path / "config.yaml"
    path.write_text("# commit: old\nrepo: o/r\ncommit: a\n", encoding="utf-8")
    assert load_config(path).commit == "a"


def test_write_commit_preserves_rest(tmp_path: Path):
    original = "# Upstream source\nrepo: vllm-project/recipes\ncommit: aaa\n# tail\n"
    path = tmp_path / "config.yaml"
    path.write_text(original, encoding="utf-8")
    write_commit(path, "bbb")
    assert path.read_text(encoding="utf-8") == original.replace("aaa", "bbb")
