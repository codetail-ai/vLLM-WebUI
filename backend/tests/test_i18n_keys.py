import ast
import json
from pathlib import Path

import pytest

from app import i18n_keys
from app.benchmarks.statuses import AbortReason

_REPO_ROOT = Path(__file__).resolve().parents[2]
_APP_DIR = Path(__file__).resolve().parents[1] / "app"
CORE_EN_PATH = _REPO_ROOT / "web" / "src" / "core" / "i18n" / "en.json"

CORE_EN = json.loads(CORE_EN_PATH.read_text(encoding="utf-8"))


def _resolve(path: str) -> object | None:
    node: object = CORE_EN
    for segment in path.split("."):
        if not isinstance(node, dict) or segment not in node:
            return None
        node = node[segment]
    return node


def test_locale_file_is_where_we_think_it_is():
    assert CORE_EN_PATH.is_file(), f"{CORE_EN_PATH} not found"


def test_registry_is_not_trivially_empty():
    total = len(
        i18n_keys.API_ERROR_KEYS | i18n_keys.DEPLOYMENT_ERROR_KEYS | i18n_keys.RAW_KEYS
        | i18n_keys.DOWNLOAD_FAIL_REASON_KEYS
    )
    assert total >= 30, f"only {total} registered keys; is a family missing?"


def test_every_constant_belongs_to_exactly_one_family():
    families = (
        "API_ERROR_KEYS", "DEPLOYMENT_ERROR_KEYS", "RAW_KEYS", "DOWNLOAD_FAIL_REASON_KEYS",
    )
    declared = {
        value
        for name, value in vars(i18n_keys).items()
        if name.isupper() and name not in families and isinstance(value, str)
    }
    registered = (
        i18n_keys.API_ERROR_KEYS | i18n_keys.DEPLOYMENT_ERROR_KEYS | i18n_keys.RAW_KEYS
        | i18n_keys.DOWNLOAD_FAIL_REASON_KEYS
    )
    assert declared - registered == set(), "some constants are not registered in any family set"
    assert registered - declared == set(), "a family set contains constants that do not exist"


@pytest.mark.parametrize("key", sorted(i18n_keys.API_ERROR_KEYS))
def test_api_error_key_resolves(key: str):
    assert isinstance(_resolve(f"errors.{key}"), str), f"core/i18n/en.json is missing errors.{key}"


@pytest.mark.parametrize("key", sorted(i18n_keys.DEPLOYMENT_ERROR_KEYS))
def test_deployment_error_key_resolves(key: str):
    short = key.rsplit(".", 1)[-1]
    for suffix in ("headline", "body"):
        path = f"deploy.errors.{short}.{suffix}"
        assert isinstance(_resolve(path), str), f"core/i18n/en.json is missing {path}"


@pytest.mark.parametrize("key", sorted(i18n_keys.RAW_KEYS))
def test_raw_key_resolves(key: str):
    assert isinstance(_resolve(key), str), f"core/i18n/en.json is missing {key}"


@pytest.mark.parametrize("key", sorted(i18n_keys.DOWNLOAD_FAIL_REASON_KEYS))
def test_download_fail_reason_key_resolves(key: str):
    path = f"deploy.download.failReason.{key}"
    assert isinstance(_resolve(path), str), f"core/i18n/en.json is missing {path}"


@pytest.mark.parametrize("reason", sorted(AbortReason))
def test_benchmark_abort_reason_resolves(reason: str):
    path = f"benchmarks.abort.{reason}"
    assert isinstance(_resolve(path), str), f"core/i18n/en.json is missing {path}"


def _http_exception_detail_literals() -> list[str]:
    offenders: list[str] = []
    for path in sorted(_APP_DIR.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", None)
            if name != "HTTPException":
                continue
            for keyword in node.keywords:
                if keyword.arg != "detail" or not isinstance(keyword.value, ast.Constant):
                    continue
                if isinstance(keyword.value.value, str):
                    rel = path.relative_to(_REPO_ROOT)
                    offenders.append(f"{rel}:{node.lineno} → {keyword.value.value}")
    return offenders


def test_no_error_key_literals_outside_the_registry():
    assert _http_exception_detail_literals() == []
