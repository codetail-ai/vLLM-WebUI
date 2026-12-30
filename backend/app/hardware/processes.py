import math
from contextlib import suppress
from dataclasses import dataclass

from app.config import Settings
from app.deployments import docker_ops
from app.deployments.gpu_assign import VLLM_DEFAULT_GPU_MEMORY_UTILIZATION
from app.deployments.overrides import OVERRIDES, flag_value
from app.hardware.service import HardwareInfo

GPU_UTIL_FLAG = OVERRIDES["gpu_memory_utilization"].flag
MIB = 1024 * 1024


@dataclass(frozen=True)
class DeploymentVram:
    used_gb: float | None
    allocated_gb: float | None
    used_mb_by_gpu: dict[int, int] | None
    allocated_mb_by_gpu: dict[int, int] | None


def gpu_process_memory(settings: Settings) -> dict[int, dict[int, int]] | None:
    if settings.mock_gpu:
        return None
    try:
        import pynvml
    except ImportError:
        return None
    try:
        pynvml.nvmlInit()
    except pynvml.NVMLError:
        return None
    try:
        result: dict[int, dict[int, int]] = {}
        for i in range(pynvml.nvmlDeviceGetCount()):
            handle = pynvml.nvmlDeviceGetHandleByIndex(i)
            try:
                procs = pynvml.nvmlDeviceGetComputeRunningProcesses(handle)
            except pynvml.NVMLError:
                continue
            result[i] = {
                p.pid: p.usedGpuMemory // MIB for p in procs if p.usedGpuMemory is not None
            }
        return result
    except pynvml.NVMLError:
        return None
    finally:
        with suppress(Exception):
            pynvml.nvmlShutdown()


def usage_by_gpu(
    gpu_procs: dict[int, dict[int, int]] | None, pids: set[int], gpu_indices: list[int]
) -> dict[int, int] | None:
    if gpu_procs is None or any(not gpu_procs.get(i) for i in gpu_indices):
        return None
    return {
        i: sum(mb for pid, mb in gpu_procs[i].items() if pid in pids) for i in gpu_indices
    }


def utilization_from_args(args: list[str]) -> float:
    value = flag_value(args, GPU_UTIL_FLAG)
    return VLLM_DEFAULT_GPU_MEMORY_UTILIZATION if value is None else float(value)


def _container_pids_and_args(container_id: str) -> tuple[set[int], list[str]]:
    return docker_ops.container_pids_and_args(docker_ops.make_client(), container_id)


def _gb(mb_by_gpu: dict[int, int] | None) -> float | None:
    return None if mb_by_gpu is None else round(sum(mb_by_gpu.values()) / 1024, 1)


def measure(
    settings: Settings,
    hardware: HardwareInfo,
    targets: list[tuple[str, str, list[int]]],
) -> dict[str, DeploymentVram]:
    gpu_procs = gpu_process_memory(settings) if targets else None
    totals = {g.index: g.vram_total_mb for g in hardware.gpus}
    out: dict[str, DeploymentVram] = {}
    for deployment_id, container_id, gpu_indices in targets:
        try:
            pids, args = _container_pids_and_args(container_id)
        except Exception:  # noqa: BLE001
            out[deployment_id] = DeploymentVram(None, None, None, None)
            continue
        used = usage_by_gpu(gpu_procs, pids, gpu_indices)
        allocated = None
        if gpu_indices and all(i in totals for i in gpu_indices):
            utilization = utilization_from_args(args)
            allocated = {i: math.floor(utilization * totals[i]) for i in gpu_indices}
        out[deployment_id] = DeploymentVram(_gb(used), _gb(allocated), used, allocated)
    return out
