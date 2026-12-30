import re

from app.deployments.statuses import DeploymentStatus
from app.i18n_keys import (
    ARCHITECTURE_UNSUPPORTED,
    CONTAINER_EXITED,
    CONTAINER_NAME_CONFLICT,
    CUDA_DRIVER_INSUFFICIENT,
    DOCKER_UNAVAILABLE,
    HEALTH_TIMEOUT,
    IMAGE_PULL_FAILED,
    KV_CACHE_INSUFFICIENT,
    MODEL_ACCESS_DENIED,
    MODEL_FILES_MISSING,
    PORT_CONFLICT,
    RUNTIME_EXIT,
    RUNTIME_OOM,
    SMOKE_FAILED,
    UNKNOWN_ARGUMENT,
    VRAM_INSUFFICIENT,
)

__all__ = [
    "ARCHITECTURE_UNSUPPORTED",
    "CONTAINER_EXITED",
    "CONTAINER_NAME_CONFLICT",
    "CUDA_DRIVER_INSUFFICIENT",
    "DOCKER_UNAVAILABLE",
    "HEALTH_TIMEOUT",
    "IMAGE_PULL_FAILED",
    "KV_CACHE_INSUFFICIENT",
    "MODEL_ACCESS_DENIED",
    "MODEL_FILES_MISSING",
    "PORT_CONFLICT",
    "RUNTIME_EXIT",
    "RUNTIME_OOM",
    "SMOKE_FAILED",
    "UNKNOWN_ARGUMENT",
    "VRAM_INSUFFICIENT",
    "classify_container_failure",
    "classify_die",
    "classify_start_error",
]

_PORT_PATTERNS = ("port is already allocated", "address already in use")
_OOM_PATTERNS = (
    "CUDA out of memory",
    "OutOfMemoryError",
    "out of memory",
    "less than desired GPU memory utilization",
)

_KV_CACHE_PATTERNS = (
    "larger than the available KV cache memory",
    "larger than the maximum number of tokens that can be stored in KV cache",
)
_MAX_SEQ_LEN_RE = re.compile(r"max seq len \((\d+)\)")
_KV_SUGGESTION_RES = (
    re.compile(r"estimated maximum model length is (\d+)"),
    re.compile(r"stored in KV cache \((\d+)\)"),
)
_ARCH_RE = re.compile(r"Model architectures? \[([^\]]*)\] (?:are|is) not supported")
_UNRECOGNIZED_RE = re.compile(r"unrecognized arguments: (.+)")
_ACCESS_DENIED_PATTERNS = (
    "GatedRepoError",
    "gated repo",
    "401 Client Error",
    "403 Client Error",
)
_CUDA_DRIVER_PATTERNS = (
    "CUDA driver version is insufficient",
    "NVIDIA driver on your system is too old",
    "please update your driver to a newer version",
)


_NAME_CONFLICT_RE = re.compile(r'container name "/?([^"]+)" is already in use', re.IGNORECASE)


def _matches(text: str, patterns: tuple[str, ...]) -> bool:
    lowered = text.lower()
    return any(p.lower() in lowered for p in patterns)


def classify_start_error(message: str, port: int) -> tuple[str, dict]:
    if _matches(message, _PORT_PATTERNS):
        return PORT_CONFLICT, {"port": port}
    name_conflict = _NAME_CONFLICT_RE.search(message)
    if name_conflict:
        return CONTAINER_NAME_CONFLICT, {"name": name_conflict.group(1)}
    if _matches(message, _CUDA_DRIVER_PATTERNS):
        return CUDA_DRIVER_INSUFFICIENT, {}
    return CONTAINER_EXITED, {"exit_code": -1}


def _kv_cache_params(log_tail: str) -> dict:
    params: dict = {}
    if m := _MAX_SEQ_LEN_RE.search(log_tail):
        params["max_model_len"] = int(m.group(1))
    for pattern in _KV_SUGGESTION_RES:
        if m := pattern.search(log_tail):
            params["suggested_max_model_len"] = int(m.group(1))
            break
    return params


def classify_container_failure(exit_code: int | None, log_tail: str, port: int) -> tuple[str, dict]:
    if _matches(log_tail, _KV_CACHE_PATTERNS):
        return KV_CACHE_INSUFFICIENT, _kv_cache_params(log_tail)
    if arch := _ARCH_RE.search(log_tail):
        return ARCHITECTURE_UNSUPPORTED, {"architecture": arch.group(1).replace("'", "")}
    if unknown := _UNRECOGNIZED_RE.search(log_tail):
        return UNKNOWN_ARGUMENT, {"args": unknown.group(1).strip()}
    if _matches(log_tail, _ACCESS_DENIED_PATTERNS):
        return MODEL_ACCESS_DENIED, {}
    if _matches(log_tail, _CUDA_DRIVER_PATTERNS):
        return CUDA_DRIVER_INSUFFICIENT, {}
    if _matches(log_tail, _OOM_PATTERNS):
        return VRAM_INSUFFICIENT, {}
    if _matches(log_tail, _PORT_PATTERNS):
        return PORT_CONFLICT, {"port": port}
    return CONTAINER_EXITED, {"exit_code": exit_code if exit_code is not None else -1}


def classify_die(
    db_status: str, exit_code: int, oom_killed: bool
) -> tuple[DeploymentStatus, str | None, dict]:
    assert db_status != DeploymentStatus.STOPPING, (
        f"classify_die must not be called while stopping ({exit_code=})"
    )
    if oom_killed:
        return DeploymentStatus.FAILED, RUNTIME_OOM, {}
    if exit_code == 0 and db_status == DeploymentStatus.RUNNING:
        return DeploymentStatus.STOPPED, None, {}
    return DeploymentStatus.FAILED, RUNTIME_EXIT, {"exit_code": exit_code}
