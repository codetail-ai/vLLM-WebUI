from contextlib import suppress
from typing import Literal

from pydantic import BaseModel

from app.config import Settings
from app.i18n_keys import DRIVER_MISSING_KEY, NVML_ERROR_KEY


class GpuInfo(BaseModel):
    index: int
    name: str
    vram_total_mb: int
    vram_used_mb: int
    utilization_pct: int
    temperature_c: int
    uuid: str | None = None
    power_w: float | None = None
    power_limit_w: float | None = None


class HardwareInfo(BaseModel):
    status: Literal["ok", "no_gpu"]
    gpus: list[GpuInfo]
    total_vram_gb: float
    driver_version: str | None
    error_key: str | None


def detect_hardware(settings: Settings) -> HardwareInfo:
    if settings.mock_gpu:
        return _mock_hardware(settings)
    return _nvml_hardware()


def _ok(gpus: list[GpuInfo], driver_version: str) -> HardwareInfo:
    total = round(sum(g.vram_total_mb for g in gpus) / 1024, 1)
    return HardwareInfo(
        status="ok", gpus=gpus, total_vram_gb=total,
        driver_version=driver_version, error_key=None,
    )


def _no_gpu(error_key: str) -> HardwareInfo:
    return HardwareInfo(
        status="no_gpu", gpus=[], total_vram_gb=0.0,
        driver_version=None, error_key=error_key,
    )


def _mock_hardware(settings: Settings) -> HardwareInfo:
    vram_mb = int(settings.mock_gpu_vram_gb * 1024)
    used_mb = int(settings.mock_gpu_vram_used_gb * 1024)
    gpus = [
        GpuInfo(
            index=i, name=settings.mock_gpu_name,
            vram_total_mb=vram_mb, vram_used_mb=used_mb,
            utilization_pct=settings.mock_gpu_utilization_pct,
            temperature_c=settings.mock_gpu_temperature_c,
        )
        for i in range(settings.mock_gpu_count)
    ]
    return _ok(gpus, driver_version="mock")


def _as_str(value: bytes | str) -> str:
    return value.decode() if isinstance(value, bytes) else value


def _watts(milliwatts: int) -> float:
    return milliwatts / 1000


def _optional(pynvml, read, handle, convert):
    try:
        return convert(read(handle))
    except pynvml.NVMLError:
        return None


def _nvml_hardware() -> HardwareInfo:
    try:
        import pynvml
    except ImportError:
        return _no_gpu(DRIVER_MISSING_KEY)
    try:
        pynvml.nvmlInit()
    except pynvml.NVMLError as exc:
        missing_codes = {
            getattr(pynvml, "NVML_ERROR_LIBRARY_NOT_FOUND", None),
            getattr(pynvml, "NVML_ERROR_DRIVER_NOT_LOADED", None),
        }
        if getattr(exc, "value", None) in missing_codes:
            return _no_gpu(DRIVER_MISSING_KEY)
        return _no_gpu(NVML_ERROR_KEY)
    try:
        driver = _as_str(pynvml.nvmlSystemGetDriverVersion())
        gpus = []
        for i in range(pynvml.nvmlDeviceGetCount()):
            handle = pynvml.nvmlDeviceGetHandleByIndex(i)
            memory = pynvml.nvmlDeviceGetMemoryInfo(handle)
            util = pynvml.nvmlDeviceGetUtilizationRates(handle)
            temp = pynvml.nvmlDeviceGetTemperature(handle, pynvml.NVML_TEMPERATURE_GPU)
            gpus.append(
                GpuInfo(
                    index=i,
                    name=_as_str(pynvml.nvmlDeviceGetName(handle)),
                    vram_total_mb=memory.total // (1024 * 1024),
                    vram_used_mb=memory.used // (1024 * 1024),
                    utilization_pct=int(util.gpu),
                    temperature_c=int(temp),
                    uuid=_optional(pynvml, pynvml.nvmlDeviceGetUUID, handle, _as_str),
                    power_w=_optional(pynvml, pynvml.nvmlDeviceGetPowerUsage, handle, _watts),
                    power_limit_w=_optional(
                        pynvml, pynvml.nvmlDeviceGetEnforcedPowerLimit, handle, _watts
                    ),
                )
            )
        return _ok(gpus, driver)
    except pynvml.NVMLError:
        return _no_gpu(NVML_ERROR_KEY)
    finally:
        with suppress(Exception):
            pynvml.nvmlShutdown()
