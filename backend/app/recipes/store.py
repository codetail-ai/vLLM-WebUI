import json
from pathlib import Path

from pydantic import ValidationError

from app.recipes.models import RecipeSnapshot


class RecipeSnapshotError(RuntimeError):
    ...


def load_snapshot(path: Path) -> RecipeSnapshot:
    if not path.is_file():
        raise RecipeSnapshotError(f"recipe snapshot not found: {path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise RecipeSnapshotError(f"invalid JSON in {path}: {exc}") from exc
    try:
        return RecipeSnapshot.model_validate(data)
    except ValidationError as exc:
        raise RecipeSnapshotError(f"schema validation failed for {path}: {exc}") from exc
