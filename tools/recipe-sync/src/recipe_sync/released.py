import http.client
import json
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from recipe_sync.net import HttpGet

HF_MODELS_API = "https://huggingface.co/api/models/"
FETCH_WORKERS = 8


def fetch_released_at(hf_id: str, http_get: HttpGet) -> str | None:
    try:
        status, body = http_get(HF_MODELS_API + hf_id, {})
    except (OSError, http.client.HTTPException):
        return None
    if status != 200:
        return None
    try:
        created = json.loads(body)["createdAt"]
    except (ValueError, KeyError, TypeError):
        return None
    return created[:10] if isinstance(created, str) and len(created) >= 10 else None


def existing_released(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    recipes = json.loads(path.read_text(encoding="utf-8")).get("recipes", [])
    return {r["id"]: r["released_at"] for r in recipes if r.get("released_at")}


def resolve_released(
    recipes: Iterable[dict],
    cache: dict[str, str],
    *,
    refresh: bool,
    fetch: Callable[[str], str | None],
) -> None:
    recipes = list(recipes)
    targets = [r for r in recipes if refresh or r["id"] not in cache]
    with ThreadPoolExecutor(max_workers=FETCH_WORKERS) as pool:
        fetched = dict(zip(
            (r["id"] for r in targets), pool.map(fetch, (r["hf_id"] for r in targets)),
            strict=True,
        ))
    for recipe in recipes:
        recipe["released_at"] = fetched.get(recipe["id"]) or cache.get(recipe["id"])
