from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import yaml

from recipe_sync.exclude import check_exclude_fresh, load_exclude, manual_reason
from recipe_sync.exclusions import Exclusion, write_exclusions
from recipe_sync.gate import PairDiff, diff_pairs, existing_pairs, snapshot_pairs
from recipe_sync.msmeta import MsResolution, Probe, load_ms_meta, resolve_modelscope, save_ms_meta
from recipe_sync.normalize import NormalizeError, build_recipe, normalize_variant
from recipe_sync.output import (
    build_snapshot,
    def_error,
    load_schema,
    validate_snapshot,
    write_snapshot,
)
from recipe_sync.parse import iter_model_yamls, load_recipe_yaml
from recipe_sync.released import existing_released, resolve_released
from recipe_sync.rules import (
    classify_variant,
    is_chat_recipe,
    load_hardware_brands,
    recipe_shape_error,
    variant_repo_id,
)
from recipe_sync.thinking import existing_thinking, resolve_thinking


@dataclass
class SyncResult:
    snapshot: dict
    exclusions: list[Exclusion]
    task_mismatches: list[tuple[str, object]]
    diff: PairDiff
    blocked: bool
    ms: MsResolution


def _unparseable(path: str, variant: str | None, repo_id: str | None, msg: str) -> Exclusion:
    return Exclusion(path, variant, repo_id, "unparseable", msg)


def run(
    *,
    source_dir: Path,
    output: Path,
    schema_path: Path,
    exclude_file: Path,
    ms_meta_file: Path,
    exclusions_file: Path,
    repo: str,
    commit: str,
    today: str,
    refresh_ms: bool,
    allow_removals: bool,
    probe: Callable[[str], Probe],
    released: Callable[[str], str | None],
    thinking: Callable[[str], bool | None],
) -> SyncResult:
    entries = load_exclude(exclude_file)
    ms_cache = load_ms_meta(ms_meta_file)
    schema = load_schema(schema_path)
    brands = load_hardware_brands(source_dir)

    exclusions: list[Exclusion] = []
    upstream: dict[str, set[str] | None] = {}
    raws: dict[str, dict] = {}
    for yaml_path in iter_model_yamls(source_dir):
        rel = yaml_path.relative_to(source_dir).as_posix()
        upstream[rel] = None
        try:
            raw = load_recipe_yaml(yaml_path)
        except (yaml.YAMLError, ValueError) as exc:
            exclusions.append(_unparseable(rel, None, None, " ".join(str(exc).split())))
            continue
        shape_error = recipe_shape_error(raw)
        if shape_error is not None:
            exclusions.append(_unparseable(rel, None, None, shape_error))
            continue
        upstream[rel] = {str(name) for name in raw["variants"]}
        raws[rel] = raw

    check_exclude_fresh(entries, upstream)

    task_mismatches: list[tuple[str, object]] = []
    recipes: list[dict] = []
    for rel, raw in raws.items():
        if not is_chat_recipe(raw):
            task_mismatches.append((rel, raw["meta"].get("tasks")))
            continue
        model = raw["model"]
        kept: list[dict] = []
        for name, spec in raw["variants"].items():
            name = str(name)
            if not isinstance(spec, dict):
                exclusions.append(_unparseable(rel, name, None, "variant spec is not a mapping"))
                continue
            repo_id = variant_repo_id(model, spec) or None
            hit = classify_variant(rel, model, spec, brands, manual_reason(entries, rel, name))
            if hit is not None:
                exclusions.append(Exclusion(rel, name, repo_id, hit[0], hit[1]))
                continue
            try:
                variant = normalize_variant(name, spec, model)
            except NormalizeError as exc:
                exclusions.append(_unparseable(rel, name, repo_id, str(exc)))
                continue
            error = def_error(schema, "variant", variant)
            if error is not None:
                exclusions.append(_unparseable(rel, name, repo_id, error))
                continue
            kept.append(variant)
        if not kept:
            continue
        try:
            recipe = build_recipe(raw, rel, kept)
            error = def_error(schema, "recipe", recipe)
        except NormalizeError as exc:
            error = str(exc)
        if error is not None:
            for v in kept:
                exclusions.append(_unparseable(rel, v["name"], v["model_id"], error))
            continue
        recipes.append(recipe)

    variants = [v for r in recipes for v in r["variants"]]
    ms = resolve_modelscope(
        ms_cache,
        [v["model_id"] for v in variants],
        refresh=refresh_ms,
        probe=probe,
        today=today,
    )
    for v in variants:
        v["modelscope_id"] = ms.mapping[v["model_id"]]
    save_ms_meta(ms_meta_file, ms.entries)
    resolve_released(recipes, existing_released(output), refresh=refresh_ms, fetch=released)
    resolve_thinking(recipes, existing_thinking(output), refresh=refresh_ms, fetch=thinking)

    snapshot = build_snapshot(recipes, repo=repo, commit=commit, synced_at=today)
    validate_snapshot(snapshot, schema)
    write_exclusions(exclusions_file, commit, exclusions)

    diff = diff_pairs(existing_pairs(output), snapshot_pairs(snapshot))
    blocked = bool(diff.removed) and not allow_removals
    if not blocked:
        write_snapshot(snapshot, output)
    return SyncResult(
        snapshot=snapshot,
        exclusions=sorted(exclusions, key=lambda r: (r.path, r.variant or "")),
        task_mismatches=sorted(task_mismatches, key=lambda m: m[0]),
        diff=diff,
        blocked=blocked,
        ms=ms,
    )
