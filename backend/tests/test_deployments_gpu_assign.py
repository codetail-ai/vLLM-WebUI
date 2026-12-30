import pytest

from app.deployments.gpu_assign import (
    assign_gpus,
    fit_gpu_memory_utilization,
    required_gpu_count,
)
from app.hardware.service import GpuInfo, HardwareInfo
from app.recipes.models import Recipe, RecipeVariant


def _recipe(base_args: list[str], extra_args: list[str]) -> tuple[Recipe, RecipeVariant]:
    variant = RecipeVariant(
        name="default", model_id="org/model", precision="bf16",
        vram_minimum_gb=20.0, description="", extra_args=extra_args,
        min_vllm_version="0.11.1", extra_env={}, modelscope_id=None,
    )
    recipe = Recipe(
        id="org/model", title="Model", provider="Org", description="",
        source_url="https://example.com", hf_id="org/model",
        architecture="dense", parameter_count="7B", active_parameters="7B",
        context_length=32768, min_vllm_version="0.11.1", tasks=["text"],
        difficulty="easy", base_args=base_args, base_env={}, features={},
        variants=[variant],
    )
    return recipe, variant


def _hardware(free_gb_per_gpu: list[float]) -> HardwareInfo:
    gpus = [
        GpuInfo(index=i, name="RTX 4090", vram_total_mb=24 * 1024,
                vram_used_mb=int((24 - free) * 1024),
                utilization_pct=0, temperature_c=0)
        for i, free in enumerate(free_gb_per_gpu)
    ]
    return HardwareInfo(status="ok", gpus=gpus, total_vram_gb=24.0 * len(gpus),
                        driver_version="mock", error_key=None)


def test_required_gpu_count_default_is_one():
    recipe, variant = _recipe([], [])
    assert required_gpu_count(recipe, variant) == 1


def test_required_gpu_count_from_base_args():
    recipe, variant = _recipe(["--tensor-parallel-size", "4"], [])
    assert required_gpu_count(recipe, variant) == 4


def test_required_gpu_count_from_extra_args():
    recipe, variant = _recipe([], ["--kv-cache-dtype", "fp8", "--tensor-parallel-size", "2"])
    assert required_gpu_count(recipe, variant) == 2


def test_assign_single_gpu_ok():
    assert assign_gpus(_hardware([22.0]), 1, 20.0) == [0]


def test_assign_single_gpu_insufficient_vram():
    assert assign_gpus(_hardware([10.0]), 1, 20.0) is None


def test_assign_per_gpu_check_rejects_skewed_distribution():
    assert assign_gpus(_hardware([20.0, 2.0]), 2, 20.0) is None


def test_assign_multi_gpu_picks_lowest_indices():
    assert assign_gpus(_hardware([12.0, 3.0, 12.0, 12.0]), 2, 20.0) == [0, 2]


def test_assign_not_enough_gpus():
    assert assign_gpus(_hardware([24.0]), 2, 20.0) is None


def test_assign_no_gpu_hardware():
    hw = HardwareInfo(status="no_gpu", gpus=[], total_vram_gb=0.0,
                      driver_version=None, error_key="hardware.no_gpu.driver_missing")
    assert assign_gpus(hw, 1, 1.0) is None


def test_fit_utilization_none_when_gpu_mostly_free():
    assert fit_gpu_memory_utilization(_hardware([24.0]), [0]) is None


def test_fit_utilization_lowers_to_free_fraction_minus_headroom():
    assert fit_gpu_memory_utilization(_hardware([16.0]), [0]) == 0.62


def test_fit_utilization_uses_tightest_assigned_gpu():
    hw = _hardware([20.0, 12.0, 2.0])
    assert fit_gpu_memory_utilization(hw, [0, 1]) == 0.45


def test_fit_utilization_none_without_hardware():
    hw = HardwareInfo(status="no_gpu", gpus=[], total_vram_gb=0.0,
                      driver_version=None, error_key=None)
    assert fit_gpu_memory_utilization(hw, []) is None


@pytest.mark.parametrize("extra", [
    ["--tensor-parallel-size", "4"], ["--tensor-parallel-size=4"],
    ["--tensor_parallel_size", "4"], ["-tp", "4"], ["-tp=4"],
])
def test_required_gpu_count_custom_args_win_over_the_recipe(extra):
    recipe, variant = _recipe(["--tensor-parallel-size", "2"], [])
    assert required_gpu_count(recipe, variant, extra) == 4


def test_required_gpu_count_reads_the_equals_form_in_a_recipe():
    recipe, variant = _recipe([], ["--tensor-parallel-size=2"])
    assert required_gpu_count(recipe, variant) == 2
