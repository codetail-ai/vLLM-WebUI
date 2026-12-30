from typing import Literal

from pydantic import BaseModel

from app.hardware.service import HardwareInfo
from app.i18n_keys import VRAM_REASON_KEY
from app.recipes.models import Recipe


class VariantFit(BaseModel):
    name: str
    fits: bool


class Compatibility(BaseModel):
    status: Literal["compatible", "incompatible", "unknown"]
    best_variant: str | None
    reason_key: str | None
    reason_params: dict[str, float] | None
    variants: list[VariantFit]


def evaluate(recipe: Recipe, hardware: HardwareInfo) -> Compatibility:
    if hardware.status != "ok" or all(v.vram_minimum_gb <= 0 for v in recipe.variants):
        return Compatibility(
            status="unknown", best_variant=None,
            reason_key=None, reason_params=None, variants=[],
        )
    available = hardware.total_vram_gb
    fits = [
        VariantFit(name=v.name, fits=v.vram_minimum_gb <= available)
        for v in recipe.variants
    ]
    fitting = [v for v in recipe.variants if v.vram_minimum_gb <= available]
    if fitting:
        best = min(fitting, key=lambda v: v.vram_minimum_gb)
        return Compatibility(
            status="compatible", best_variant=best.name,
            reason_key=None, reason_params=None, variants=fits,
        )
    required = min(v.vram_minimum_gb for v in recipe.variants)
    return Compatibility(
        status="incompatible", best_variant=None,
        reason_key=VRAM_REASON_KEY,
        reason_params={"required_gb": required, "available_gb": available},
        variants=fits,
    )
