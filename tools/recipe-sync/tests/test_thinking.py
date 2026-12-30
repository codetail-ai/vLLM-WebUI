import json

import pytest

from recipe_sync.thinking import existing_thinking, fetch_thinking_default, resolve_thinking

BASE = "https://huggingface.co/a/b/resolve/main/"
HEAD = "{% for m in messages %}{{ m.content }}{% endfor %}"
OFF_BY_DEFAULT = HEAD + (
    "{%- if enable_thinking is defined and enable_thinking is true %}<think>"
    "{%- else %}<think></think>{%- endif %}"
)
ON_BY_DEFAULT = HEAD + (
    "{%- if enable_thinking is defined and enable_thinking is false %}<think></think>{%- endif %}"
)


def _site(files):
    def http_get(url, headers):
        body = files.get(url.removeprefix(BASE))
        return (404, b"") if body is None else (200, body.encode())

    return http_get


@pytest.mark.parametrize(("template", "expected"), [
    (OFF_BY_DEFAULT, False),
    (ON_BY_DEFAULT, True),
    ("{% if messages %}{% generation %}x{% endgeneration %}{% endif %}" + ON_BY_DEFAULT, True),
    (HEAD, None),
    ("{% if", None),
    ("{{ raise_exception('no') }}", None),
    ("{{ ''.__class__.__mro__ }}", None),
])
def test_default_comes_from_rendering_the_chat_template(template, expected):
    assert fetch_thinking_default("a/b", _site({"chat_template.jinja": template})) is expected


@pytest.mark.parametrize("value", [
    OFF_BY_DEFAULT,
    [{"name": "tool_use", "template": HEAD}, {"name": "default", "template": OFF_BY_DEFAULT}],
])
def test_template_falls_back_to_tokenizer_config(value):
    files = {"tokenizer_config.json": json.dumps({"chat_template": value})}
    assert fetch_thinking_default("a/b", _site(files)) is False


def test_unreadable_templates_are_unknown():
    def broken(url, headers):
        raise OSError("down")

    assert fetch_thinking_default("a/b", broken) is None
    assert fetch_thinking_default("a/b", lambda u, h: (401, b"")) is None
    assert fetch_thinking_default("a/b", _site({"tokenizer_config.json": "[]"})) is None


def _recipe(model_id, *args):
    features = {"reasoning": {"description": "", "args": list(args)}} if args else {}
    return {"features": features, "variants": [{"model_id": model_id, "thinking_default": None}]}


def test_only_models_served_with_the_qwen3_parser_are_fetched():
    calls = []

    def fetch(model_id):
        calls.append(model_id)
        return False

    recipes = [
        _recipe("a/qwen", "--reasoning-parser", "qwen3"),
        _recipe("a/other", "--reasoning-parser", "glm45"),
        _recipe("a/none"),
    ]
    resolve_thinking(recipes, {}, refresh=False, fetch=fetch)
    assert calls == ["a/qwen"]
    assert [r["variants"][0]["thinking_default"] for r in recipes] == [False, None, None]


def test_cached_value_is_reused_and_survives_a_failed_refresh():
    recipes = [_recipe("a/b", "--reasoning-parser", "qwen3")]
    resolve_thinking(recipes, {"a/b": False}, refresh=False, fetch=lambda _: pytest.fail("fetched"))
    assert recipes[0]["variants"][0]["thinking_default"] is False
    resolve_thinking(recipes, {"a/b": False}, refresh=True, fetch=lambda _: None)
    assert recipes[0]["variants"][0]["thinking_default"] is False
    resolve_thinking(recipes, {"a/b": False}, refresh=True, fetch=lambda _: True)
    assert recipes[0]["variants"][0]["thinking_default"] is True


def test_existing_thinking_reads_known_values_from_snapshot(tmp_path):
    path = tmp_path / "out.json"
    assert existing_thinking(path) == {}
    path.write_text(json.dumps({"recipes": [{"variants": [
        {"model_id": "a/off", "thinking_default": False},
        {"model_id": "a/on", "thinking_default": True},
        {"model_id": "a/unknown", "thinking_default": None},
        {"name": "old"},
    ]}]}), encoding="utf-8")
    assert existing_thinking(path) == {"a/off": False, "a/on": True}
