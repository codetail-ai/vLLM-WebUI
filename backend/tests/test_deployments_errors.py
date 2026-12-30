import pytest

from app.deployments import errors
from app.deployments.statuses import DeploymentStatus


def test_start_error_port_allocated():
    key, params = errors.classify_start_error(
        'driver failed programming external connectivity: Bind for 0.0.0.0:8100 failed: '
        'port is already allocated', port=8100)
    assert key == errors.PORT_CONFLICT
    assert params == {"port": 8100}


def test_start_error_address_in_use():
    key, params = errors.classify_start_error(
        "listen tcp4 0.0.0.0:8100: bind: address already in use", port=8100)
    assert key == errors.PORT_CONFLICT


def test_start_error_container_name_conflict():
    key, params = errors.classify_start_error(
        'Conflict. The container name "/vllm-qwen-qwen3-5-4b" is already in use by '
        'container "abc123". You have to remove (or rename) that container to be able '
        "to reuse that name.",
        port=8100,
    )
    assert key == errors.CONTAINER_NAME_CONFLICT
    assert params == {"name": "vllm-qwen-qwen3-5-4b"}


def test_start_error_other():
    key, params = errors.classify_start_error("some docker daemon error", port=8100)
    assert key == errors.CONTAINER_EXITED
    assert params == {"exit_code": -1}


def test_container_failure_cuda_oom():
    key, params = errors.classify_container_failure(
        1, "torch.OutOfMemoryError: CUDA out of memory. Tried to allocate...", port=8100)
    assert key == errors.VRAM_INSUFFICIENT
    assert params == {}


def test_container_failure_startup_vram_shortage():
    key, params = errors.classify_container_failure(
        1,
        "ValueError: Free memory on device cuda:0 (6.83/7.96 GiB) on startup is less "
        "than desired GPU memory utilization (0.92, 7.32 GiB). Decrease GPU memory "
        "utilization or reduce GPU memory used by other processes.",
        port=8100,
    )
    assert key == errors.VRAM_INSUFFICIENT
    assert params == {}


def test_container_failure_port_in_log():
    key, params = errors.classify_container_failure(
        1, "ERROR: [Errno 98] address already in use", port=8100)
    assert key == errors.PORT_CONFLICT
    assert params == {"port": 8100}


def test_container_failure_generic_exit():
    key, params = errors.classify_container_failure(137, "Killed", port=8100)
    assert key == errors.CONTAINER_EXITED
    assert params == {"exit_code": 137}


def test_container_failure_none_exit_code():
    key, params = errors.classify_container_failure(None, "", port=8100)
    assert params == {"exit_code": -1}


def test_classify_die_rejects_stopping():
    with pytest.raises(AssertionError):
        errors.classify_die(DeploymentStatus.STOPPING, 137, False)


def test_classify_die_running_exit_zero_is_external_stop():
    assert errors.classify_die(DeploymentStatus.RUNNING, 0, False) == (
        DeploymentStatus.STOPPED, None, {}
    )


def test_classify_die_oom_only_when_flag_set():
    assert errors.classify_die(DeploymentStatus.RUNNING, 1, True) == (
        DeploymentStatus.FAILED, errors.RUNTIME_OOM, {}
    )
    assert errors.classify_die(DeploymentStatus.RUNNING, 137, True) == (
        DeploymentStatus.FAILED, errors.RUNTIME_OOM, {}
    )


def test_classify_die_external_kill_137_without_flag_is_runtime_exit():
    assert errors.classify_die(DeploymentStatus.RUNNING, 137, False) == (
        DeploymentStatus.FAILED, errors.RUNTIME_EXIT, {"exit_code": 137}
    )


def test_classify_die_nonzero_exit():
    assert errors.classify_die(DeploymentStatus.RUNNING, 2, False) == (
        DeploymentStatus.FAILED, errors.RUNTIME_EXIT, {"exit_code": 2}
    )
    assert errors.classify_die(DeploymentStatus.CHECKING_HEALTH, 0, False) == (
        DeploymentStatus.FAILED, errors.RUNTIME_EXIT, {"exit_code": 0}
    )


def test_container_failure_kv_cache_v1_parses_estimated_max_len():
    key, params = errors.classify_container_failure(
        1,
        "ValueError: To serve at least one request with the models's max seq len "
        "(131072), (16.00 GiB KV cache is needed, which is larger than the available KV "
        "cache memory (8.50 GiB). Based on the available memory, the estimated maximum "
        "model length is 69632. Try increasing `gpu_memory_utilization` or decreasing "
        "`max_model_len` when initializing the engine.",
        port=8100,
    )
    assert key == errors.KV_CACHE_INSUFFICIENT
    assert params == {"max_model_len": 131072, "suggested_max_model_len": 69632}


def test_container_failure_kv_cache_v0_parses_token_capacity():
    key, params = errors.classify_container_failure(
        1,
        "ValueError: The model's max seq len (32768) is larger than the maximum number "
        "of tokens that can be stored in KV cache (16384). Try increasing "
        "`gpu_memory_utilization` or decreasing `max_model_len` when initializing the engine.",
        port=8100,
    )
    assert key == errors.KV_CACHE_INSUFFICIENT
    assert params == {"max_model_len": 32768, "suggested_max_model_len": 16384}


def test_container_failure_kv_cache_without_numbers():
    key, params = errors.classify_container_failure(
        1, "is larger than the available KV cache memory", port=8100,
    )
    assert key == errors.KV_CACHE_INSUFFICIENT
    assert params == {}


def test_container_failure_unsupported_architecture():
    key, params = errors.classify_container_failure(
        1,
        "ValueError: Model architectures ['FooForCausalLM'] are not supported for now. "
        "Supported architectures: dict_keys([...])",
        port=8100,
    )
    assert key == errors.ARCHITECTURE_UNSUPPORTED
    assert params == {"architecture": "FooForCausalLM"}


def test_container_failure_unrecognized_arguments():
    key, params = errors.classify_container_failure(
        2,
        "usage: vllm serve [-h] ...\n"
        "vllm serve: error: unrecognized arguments: --bogus-flag 3\n",
        port=8100,
    )
    assert key == errors.UNKNOWN_ARGUMENT
    assert params == {"args": "--bogus-flag 3"}


@pytest.mark.parametrize(
    "log",
    [
        "huggingface_hub.errors.GatedRepoError: 401 Client Error. Cannot access gated repo",
        "requests.exceptions.HTTPError: 403 Client Error: Forbidden for url: https://huggingface.co/x",
        "OSError: You are trying to access a gated repo.",
    ],
)
def test_container_failure_model_access_denied(log):
    key, params = errors.classify_container_failure(1, log, port=8100)
    assert key == errors.MODEL_ACCESS_DENIED
    assert params == {}


@pytest.mark.parametrize(
    "log",
    [
        "RuntimeError: The NVIDIA driver on your system is too old (found version 12020).",
        "CUDA driver version is insufficient for CUDA runtime version",
    ],
)
def test_container_failure_cuda_driver_insufficient(log):
    key, params = errors.classify_container_failure(1, log, port=8100)
    assert key == errors.CUDA_DRIVER_INSUFFICIENT
    assert params == {}


def test_start_error_cuda_driver_requirement():
    key, params = errors.classify_start_error(
        "OCI runtime create failed: nvidia-container-cli: requirement error: unsatisfied "
        "condition: cuda>=12.8, please update your driver to a newer version",
        port=8100,
    )
    assert key == errors.CUDA_DRIVER_INSUFFICIENT
    assert params == {}
