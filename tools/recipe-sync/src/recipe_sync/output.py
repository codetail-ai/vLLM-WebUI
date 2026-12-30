import json
from pathlib import Path

from jsonschema import Draft202012Validator
from jsonschema.exceptions import best_match


def build_snapshot(recipes: list[dict], repo: str, commit: str, synced_at: str) -> dict:
    return {
        "schema_version": 2,
        "source": {"repo": repo, "commit": commit, "synced_at": synced_at},
        "recipes": sorted(recipes, key=lambda r: r["id"]),
    }


def validate_snapshot(snapshot: dict, schema: dict) -> None:
    Draft202012Validator(schema).validate(snapshot)


def write_snapshot(snapshot: dict, out_path: Path) -> None:
    out_path.write_text(
        json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def load_schema(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def def_error(schema: dict, def_name: str, obj: dict) -> str | None:
    validator = Draft202012Validator({"$ref": f"#/$defs/{def_name}", "$defs": schema["$defs"]})
    error = best_match(validator.iter_errors(obj))
    if error is None:
        return None
    return f"{'/'.join(str(p) for p in error.absolute_path) or '<root>'}: {error.message}"
