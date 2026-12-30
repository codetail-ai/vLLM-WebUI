from pathlib import Path

from app.hardware.service import GpuInfo, HardwareInfo
from app.recipes.compatibility import VRAM_REASON_KEY, evaluate
from app.recipes.store import load_snapshot

SNAPSHOT = load_snapshot(Path(__file__).parent / "fixtures" / "recipes-seed.json")
RECIPES = {r.id: r for r in SNAPSHOT.recipes}


def hardware(total_gb: float, count: int = 1) -> HardwareInfo:
    per_gpu_mb = int(total_gb * 1024 / count)
    return HardwareInfo(
        status="ok",
        gpus=[
            GpuInfo(
                index=i, name="GPU", vram_total_mb=per_gpu_mb, vram_used_mb=0,
                utilization_pct=0, temperature_c=0,
            )
            for i in range(count)
        ],
        total_vram_gb=total_gb,
        driver_version="mock",
        error_key=None,
    )


NO_GPU = HardwareInfo(
    status="no_gpu", gpus=[], total_vram_gb=0.0,
    driver_version=None, error_key="hardware.no_gpu.driver_missing",
)


def test_single_24gb_fits_qwen27b_via_int4():
    result = evaluate(RECIPES["qwen/qwen3.5-27b"], hardware(24.0))
    assert result.status == "compatible"
    assert result.best_variant == "gptq_int4"
    assert result.reason_key is None
    assert [(v.name, v.fits) for v in result.variants] == [
        ("gptq_int4", True), ("fp8", False), ("default", False),
    ]


def test_8gb_rejects_qwen27b_with_reason_params():
    result = evaluate(RECIPES["qwen/qwen3.5-27b"], hardware(8.0))
    assert result.status == "incompatible"
    assert result.best_variant is None
    assert result.reason_key == VRAM_REASON_KEY
    assert result.reason_params == {"required_gb": 17, "available_gb": 8.0}


def test_multi_gpu_vram_is_summed():
    result = evaluate(RECIPES["qwen/qwen3.5-27b"], hardware(160.0, count=2))
    assert result.status == "compatible"
    assert result.best_variant == "gptq_int4"
    assert all(v.fits for v in result.variants)


def test_8gb_fits_llama_via_nvfp4():
    result = evaluate(RECIPES["meta-llama/llama-3.1-8b-instruct"], hardware(8.0))
    assert result.status == "compatible"
    assert result.best_variant == "nvfp4"


def test_boundary_exact_vram_fits():
    result = evaluate(RECIPES["openai/gpt-oss-20b"], hardware(16.0))
    assert result.status == "compatible"
    assert result.best_variant == "default"


def test_no_gpu_yields_unknown():
    result = evaluate(RECIPES["qwen/qwen3.5-27b"], NO_GPU)
    assert result.status == "unknown"
    assert result.best_variant is None
    assert result.reason_key is None
    assert result.reason_params is None
    assert result.variants == []


def test_missing_vram_reference_is_unknown():
    recipe = RECIPES["qwen/qwen3.5-4b"]
    variants = [v.model_copy(update={"vram_minimum_gb": 0}) for v in recipe.variants]
    result = evaluate(recipe.model_copy(update={"variants": variants}), hardware(24.0))
    assert result.status == "unknown"
    assert result.variants == []
