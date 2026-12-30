from recipe_sync.rules import layered

SITE_BASE = "https://recipes.vllm.ai"


class NormalizeError(ValueError):
    ...


_SHAPE_ERRORS = (KeyError, TypeError, AttributeError, ValueError)


def normalize_variant(name: str, spec: dict, model: dict) -> dict:
    try:
        return {
            "name": name,
            "model_id": spec.get("model_id", model["model_id"]),
            "precision": spec["precision"],
            "vram_minimum_gb": spec["vram_minimum_gb"],
            "description": spec.get("description", ""),
            "extra_args": spec.get("extra_args", []),
            "min_vllm_version": layered(model, spec, "min_vllm_version")[0],
            "extra_env": spec.get("extra_env") or {},
            "modelscope_id": None,
            "thinking_default": None,
        }
    except _SHAPE_ERRORS as exc:
        raise NormalizeError(f"variant {name}: missing or malformed field ({exc!r})") from exc


def _version_key(version: str) -> tuple[int, ...]:
    return tuple(int(p) for p in version.split("."))


def build_recipe(raw: dict, rel_path: str, variants: list[dict]) -> dict:
    try:
        meta = raw["meta"]
        model = raw["model"]
        hf_id = model["model_id"]
        _, org_dir, filename = rel_path.split("/")
        stem = filename.removesuffix(".yaml")
        features = {
            name: {"description": spec.get("description", ""), "args": spec.get("args", [])}
            for name, spec in (raw.get("features") or {}).items()
        }
        versions = [v["min_vllm_version"] for v in variants if v["min_vllm_version"] is not None]
        return {
            "id": hf_id.lower(),
            "title": meta["title"],
            "provider": meta["provider"],
            "description": meta.get("description", ""),
            "source_url": f"{SITE_BASE}/{org_dir}/{stem}",
            "hf_id": hf_id,
            "architecture": model["architecture"],
            "parameter_count": model["parameter_count"],
            "active_parameters": model.get("active_parameters", model["parameter_count"]),
            "context_length": model["context_length"],
            "min_vllm_version": min(versions, key=_version_key) if versions else None,
            "tasks": meta["tasks"],
            "difficulty": meta.get("difficulty", "intermediate"),
            "base_args": model.get("base_args") or [],
            "base_env": model.get("base_env") or {},
            "features": features,
            "variants": sorted(variants, key=lambda v: (v["vram_minimum_gb"], v["name"])),
            "released_at": None,
        }
    except _SHAPE_ERRORS as exc:
        raise NormalizeError(f"{rel_path}: missing or malformed field ({exc!r})") from exc
