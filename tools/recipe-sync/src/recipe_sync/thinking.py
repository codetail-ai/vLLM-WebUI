import http.client
import json
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from jinja2 import TemplateError
from jinja2.ext import Extension
from jinja2.sandbox import ImmutableSandboxedEnvironment

from recipe_sync.net import HttpGet

HF_FILE = "https://huggingface.co/{repo}/resolve/main/{name}"
FETCH_WORKERS = 8
PARSER_ASSUMING_THINKING = ["--reasoning-parser", "qwen3"]
_MESSAGES = [{"role": "user", "content": "Hi"}]


def _read(repo: str, name: str, http_get: HttpGet) -> str | None:
    try:
        status, body = http_get(HF_FILE.format(repo=repo, name=name), {})
    except (OSError, http.client.HTTPException):
        return None
    return body.decode(errors="replace") if status == 200 else None


def _template(repo: str, http_get: HttpGet) -> str | None:
    template = _read(repo, "chat_template.jinja", http_get)
    if template is not None:
        return template
    try:
        value = json.loads(_read(repo, "tokenizer_config.json", http_get) or "")["chat_template"]
        if isinstance(value, list):
            value = {item["name"]: item["template"] for item in value}["default"]
    except (ValueError, KeyError, TypeError):
        return None
    return value if isinstance(value, str) else None


class _GenerationTag(Extension):
    tags = {"generation"}

    def parse(self, parser):
        next(parser.stream)
        return parser.parse_statements(("name:endgeneration",), drop_needle=True)


def _raise_exception(message: str) -> None:
    raise TemplateError(message)


def fetch_thinking_default(model_id: str, http_get: HttpGet) -> bool | None:
    source = _template(model_id, http_get)
    if source is None:
        return None
    env = ImmutableSandboxedEnvironment(
        trim_blocks=True,
        lstrip_blocks=True,
        extensions=["jinja2.ext.loopcontrols", _GenerationTag],
    )
    env.globals["raise_exception"] = _raise_exception
    env.globals["strftime_now"] = lambda _format: ""
    try:
        template = env.from_string(source)
        unset, on, off = (
            template.render(messages=_MESSAGES, add_generation_prompt=True, **kwargs)
            for kwargs in ({}, {"enable_thinking": True}, {"enable_thinking": False})
        )
    except Exception:  # noqa: BLE001
        return None
    if on == off or unset not in (on, off):
        return None
    return unset == on


def existing_thinking(path: Path) -> dict[str, bool]:
    if not path.exists():
        return {}
    recipes = json.loads(path.read_text(encoding="utf-8")).get("recipes", [])
    return {
        v["model_id"]: v["thinking_default"]
        for r in recipes
        for v in r["variants"]
        if v.get("thinking_default") is not None
    }


def resolve_thinking(
    recipes: Iterable[dict],
    cache: dict[str, bool],
    *,
    refresh: bool,
    fetch: Callable[[str], bool | None],
) -> None:
    variants = [
        v
        for r in recipes
        if r["features"].get("reasoning", {}).get("args") == PARSER_ASSUMING_THINKING
        for v in r["variants"]
    ]
    targets = sorted({v["model_id"] for v in variants if refresh or v["model_id"] not in cache})
    with ThreadPoolExecutor(max_workers=FETCH_WORKERS) as pool:
        fetched = dict(zip(targets, pool.map(fetch, targets), strict=True))
    for variant in variants:
        value = fetched.get(variant["model_id"])
        variant["thinking_default"] = (
            cache.get(variant["model_id"]) if value is None else value
        )
