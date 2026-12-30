import math
from collections.abc import Sequence

from app.deployments.overrides import tensor_parallel_size
from app.hardware.service import GpuInfo, HardwareInfo
from app.recipes.models import Recipe, RecipeVariant


def required_gpu_count(
    recipe: Recipe, variant: RecipeVariant, extra_args: Sequence[str] = ()
) -> int:
    return (
        tensor_parallel_size(list(extra_args))
        or tensor_parallel_size([*recipe.base_args, *variant.extra_args])
        or 1
    )


def _free_gb(vram_total_mb: int, vram_used_mb: int) -> float:
    return (vram_total_mb - vram_used_mb) / 1024


def assign_gpus(
    hardware: HardwareInfo, gpu_count: int, vram_minimum_gb: float
) -> list[int] | None:
    if hardware.status != "ok":
        return None
    per_gpu_gb = vram_minimum_gb / gpu_count
    eligible = [
        gpu.index for gpu in hardware.gpus
        if _free_gb(gpu.vram_total_mb, gpu.vram_used_mb) >= per_gpu_gb
    ]
    if len(eligible) < gpu_count:
        return None
    return eligible[:gpu_count]


VLLM_DEFAULT_GPU_MEMORY_UTILIZATION = 0.92
UTILIZATION_HEADROOM_MB = 1024


def fit_gpu_memory_utilization(hardware: HardwareInfo, gpu_indices: list[int]) -> float | None:
    fraction = max_gpu_memory_utilization(hardware, gpu_indices)
    if fraction is None or fraction >= VLLM_DEFAULT_GPU_MEMORY_UTILIZATION:
        return None
    return fraction


def _gpu_fraction(gpu: GpuInfo) -> float:
    return (gpu.vram_total_mb - gpu.vram_used_mb - UTILIZATION_HEADROOM_MB) / gpu.vram_total_mb


def max_gpu_memory_utilization(hardware: HardwareInfo, gpu_indices: list[int]) -> float | None:
    if hardware.status != "ok":
        return None
    gpus = [g for g in hardware.gpus if g.index in gpu_indices]
    if not gpus:
        return None
    return math.floor(min(_gpu_fraction(g) for g in gpus) * 100) / 100


def utilization_shortfalls(
    hardware: HardwareInfo, gpu_indices: list[int], utilization: float
) -> list[dict]:
    if hardware.status != "ok":
        return []
    suggested = max_gpu_memory_utilization(hardware, gpu_indices)
    shortfalls = []
    for gpu in hardware.gpus:
        if gpu.index not in gpu_indices or utilization <= _gpu_fraction(gpu):
            continue
        item = {
            "gpu": gpu.index,
            "need_gb": round(utilization * gpu.vram_total_mb / 1024, 1),
            "free_gb": round((gpu.vram_total_mb - gpu.vram_used_mb) / 1024, 1),
        }
        if suggested is not None and suggested > 0:
            item["suggested"] = suggested
        shortfalls.append(item)
    return shortfalls
