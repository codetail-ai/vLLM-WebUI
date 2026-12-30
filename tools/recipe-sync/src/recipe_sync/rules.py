from collections.abc import Mapping
from pathlib import Path

import yaml

NON_CHAT_KEYWORDS = ("ocr", "asr", "transcribe", "diffusion", "whisper", "voxtral", "translate")

_ALLOWED_NON_NVIDIA_BRANDS = {"Intel", "Google"}

CHAT_TASKS = {"text", "multimodal"}
EXCLUDED_TASKS = {"omni", "embedding"}


def is_chat_recipe(raw: dict) -> bool:
    tasks = set(raw.get("meta", {}).get("tasks") or [])
    return bool(tasks & CHAT_TASKS) and not (tasks & EXCLUDED_TASKS)


def _is_str_list(value: object) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def recipe_shape_error(raw: dict) -> str | None:
    for key in ("meta", "model", "variants"):
        if not isinstance(raw.get(key), dict):
            return f"{key} is not a mapping"
    tasks = raw["meta"].get("tasks")
    if tasks is not None and not _is_str_list(tasks):
        return "meta.tasks is not a list of strings"
    if not raw["variants"]:
        return "variants is empty"
    return None


def load_hardware_brands(repo_root: Path) -> dict[str, str]:
    path = repo_root / "taxonomy.yaml"
    if not path.is_file():
        raise ValueError(f"taxonomy.yaml not found under {repo_root}")
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    profiles = data.get("hardware_profiles") if isinstance(data, dict) else None
    if not isinstance(profiles, dict):
        raise ValueError(f"taxonomy.yaml has no hardware_profiles mapping: {path}")
    return {code: spec.get("brand") for code, spec in profiles.items() if isinstance(spec, dict)}


def layered(model: dict, spec: dict, key: str) -> tuple[object, str | None]:
    if spec.get(key) is not None:
        return spec[key], "variant"
    if model.get(key) is not None:
        return model[key], "model"
    return None, None


def variant_repo_id(model: dict, spec: dict) -> str:
    value, _ = layered(model, spec, "model_id")
    return value if isinstance(value, str) else ""


def classify_variant(
    rel_path: str,
    model: dict,
    spec: dict,
    brands: Mapping[str, str],
    manual_reason: str | None,
) -> tuple[str, str] | None:
    if manual_reason is not None:
        return "manual", manual_reason

    repo_id = variant_repo_id(model, spec)

    haystacks = (rel_path.lower(), repo_id.lower())
    for keyword in NON_CHAT_KEYWORDS:
        if any(keyword in text for text in haystacks):
            return "non_chat", f"keyword: {keyword}"

    name = repo_id.rsplit("/", 1)[-1].lower()
    if "base" in name.split("-"):
        return "base_model", f"repo_id: {repo_id}"

    hardware = spec.get("supported_hardware")
    if hardware is not None and not _is_str_list(hardware):
        return "unparseable", "supported_hardware is not a list of strings"
    if hardware:
        has_nvidia = any(brands.get(h) == "NVIDIA" or h.startswith("arch:sm") for h in hardware)
        only_allowed = all(brands.get(h) in _ALLOWED_NON_NVIDIA_BRANDS for h in hardware)
        if not has_nvidia and not only_allowed:
            return "non_nvidia", f"supported_hardware: {', '.join(hardware)}"

    version, version_layer = layered(model, spec, "min_vllm_version")
    if version == "nightly":
        return "nightly", f"min_vllm_version: nightly ({version_layer})"
    required, required_layer = layered(model, spec, "nightly_required")
    if required is True:
        return "nightly", f"nightly_required: true ({required_layer})"

    return None
