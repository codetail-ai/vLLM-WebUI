import json
import re
import shlex
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

CONTROL_FLAGS = frozenset(
    {"--model", "--host", "--port", "--served-model-name", "--api-key"}
)


def normalize_flag(token: str) -> str:
    flag = token.split("=", 1)[0]
    if not flag.startswith("--"):
        return flag
    head, dot, rest = flag.partition(".")
    return head.replace("_", "-") + dot + rest


def without_flag(args: list[str], flag: str) -> list[str]:
    result: list[str] = []
    dropping = False
    for tok in args:
        if re.match(r"--?[A-Za-z]", tok):
            dropping = normalize_flag(tok) == flag
        if not dropping:
            result.append(tok)
    return result


def flag_value(args: list[str], flag: str) -> str | None:
    for i in range(len(args) - 1, -1, -1):
        if normalize_flag(args[i]) == flag:
            if "=" in args[i]:
                return args[i].split("=", 1)[1]
            return args[i + 1] if i + 1 < len(args) else None
    return None


class OverrideValidationError(ValueError):
    ...


TENSOR_PARALLEL_FLAGS = ("--tensor-parallel-size", "-tp")


def tensor_parallel_size(args: list[str]) -> int | None:
    if not any(normalize_flag(tok) in TENSOR_PARALLEL_FLAGS for tok in args):
        return None
    for flag in TENSOR_PARALLEL_FLAGS:
        value = flag_value(args, flag)
        if value is not None and value.isdecimal() and int(value) > 0:
            return int(value)
    raise OverrideValidationError("tensor-parallel-size must be a positive integer")


@dataclass(frozen=True)
class OverrideSpec:
    flag: str
    serialize: Callable[[Any], str]
    validate: Callable[[Any], None]


def _positive_int(value: Any) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise OverrideValidationError("max_model_len must be a positive integer")


def _unit_float(value: Any) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise OverrideValidationError("gpu_memory_utilization must be a number")
    if not 0 < float(value) <= 1:
        raise OverrideValidationError("gpu_memory_utilization must be between 0 and 1")


OVERRIDES: dict[str, OverrideSpec] = {
    "max_model_len": OverrideSpec("--max-model-len", str, _positive_int),
    "gpu_memory_utilization": OverrideSpec(
        "--gpu-memory-utilization", str, _unit_float
    ),
}

MANAGED_FLAGS = frozenset(spec.flag for spec in OVERRIDES.values())


STARTUP_TIMEOUT_MIN_MINUTES = 1
STARTUP_TIMEOUT_MAX_MINUTES = 1440

_IMAGE_TAG_PATTERN = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}")

_ENV_KEY_PATTERN = re.compile(r"[A-Z_][A-Z0-9_]*")
API_KEY_ENV = "VLLM_API_KEY"
RESERVED_ENV_KEYS = frozenset({"CUDA_VISIBLE_DEVICES", "NVIDIA_VISIBLE_DEVICES", API_KEY_ENV})


@dataclass(frozen=True)
class Overrides:
    params: dict[str, Any] = field(default_factory=dict)
    extra_args: list[str] = field(default_factory=list)
    startup_timeout_minutes: int | None = None
    image_tag: str | None = None
    env: dict[str, str] = field(default_factory=dict)

    def is_empty(self) -> bool:
        return (
            not self.params and not self.extra_args and self.startup_timeout_minutes is None
            and self.image_tag is None and not self.env
        )


def validate_params(params: dict[str, Any]) -> None:
    for key, value in params.items():
        spec = OVERRIDES.get(key)
        if spec is None:
            raise OverrideValidationError(f"unknown override parameter: {key}")
        spec.validate(value)


def parse_extra_args(raw: str) -> list[str]:
    try:
        tokens = shlex.split(raw)
    except ValueError as exc:
        raise OverrideValidationError(f"cannot parse custom args: {exc}") from exc
    for tok in tokens:
        flag = normalize_flag(tok)
        if flag in CONTROL_FLAGS:
            raise OverrideValidationError(f"control parameter cannot be overridden: {flag}")
        if flag in MANAGED_FLAGS:
            raise OverrideValidationError(f"use the dedicated field instead of {flag}")
    tensor_parallel_size(tokens)
    return tokens


def validate_startup_timeout(value: Any) -> None:
    if value is None:
        return
    if (
        isinstance(value, bool) or not isinstance(value, int)
        or not STARTUP_TIMEOUT_MIN_MINUTES <= value <= STARTUP_TIMEOUT_MAX_MINUTES
    ):
        raise OverrideValidationError(
            f"startup_timeout_minutes must be an integer from {STARTUP_TIMEOUT_MIN_MINUTES} "
            f"to {STARTUP_TIMEOUT_MAX_MINUTES}"
        )


def validate_image_tag(value: str | None) -> None:
    if value is not None and _IMAGE_TAG_PATTERN.fullmatch(value) is None:
        raise OverrideValidationError(f"invalid image tag: {value}")


def validate_env(env: dict[str, Any]) -> None:
    for key, value in env.items():
        if _ENV_KEY_PATTERN.fullmatch(key) is None:
            raise OverrideValidationError(f"invalid environment variable name: {key}")
        if key in RESERVED_ENV_KEYS:
            raise OverrideValidationError(f"reserved environment variable: {key}")
        if not isinstance(value, str):
            raise OverrideValidationError(f"environment variable {key} must be a string")


def build_overrides(
    params: dict[str, Any], extra_args_raw: str, startup_timeout_minutes: int | None = None,
    image_tag: str | None = None, env: dict[str, Any] | None = None,
) -> Overrides:
    validate_params(params)
    validate_startup_timeout(startup_timeout_minutes)
    validate_image_tag(image_tag)
    validate_env(env or {})
    return Overrides(
        params=dict(params), extra_args=parse_extra_args(extra_args_raw),
        startup_timeout_minutes=startup_timeout_minutes,
        image_tag=image_tag, env=dict(env or {}),
    )


def parse_overrides(raw: str | None) -> Overrides:
    if not raw:
        return Overrides()
    data = json.loads(raw)
    return Overrides(
        params=data.get("params", {}),
        extra_args=data.get("extra_args", []),
        startup_timeout_minutes=data.get("startup_timeout_minutes"),
        image_tag=data.get("image_tag"),
        env=data.get("env", {}),
    )


def dump_overrides(overrides: Overrides) -> str:
    data: dict[str, Any] = {"params": overrides.params, "extra_args": overrides.extra_args}
    if overrides.startup_timeout_minutes is not None:
        data["startup_timeout_minutes"] = overrides.startup_timeout_minutes
    if overrides.image_tag is not None:
        data["image_tag"] = overrides.image_tag
    if overrides.env:
        data["env"] = overrides.env
    return json.dumps(data)
