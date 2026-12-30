from pathlib import Path

import yaml


def iter_model_yamls(repo_root: Path) -> list[Path]:
    return sorted((repo_root / "models").rglob("*.yaml"))


def load_recipe_yaml(path: Path) -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("not a YAML mapping")
    return data
