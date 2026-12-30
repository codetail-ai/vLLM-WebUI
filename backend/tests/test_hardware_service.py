import sys
import types

import pytest

from app.config import Settings
from app.hardware.service import DRIVER_MISSING_KEY, NVML_ERROR_KEY, detect_hardware


def mock_settings(monkeypatch, **env):
    monkeypatch.setenv("MOCK_GPU", "1")
    for key, value in env.items():
        monkeypatch.setenv(key, str(value))
    return Settings()


@pytest.mark.parametrize(
    ("name", "count", "vram_gb", "expected_total"),
    [
        ("NVIDIA GeForce RTX 4090", 1, 24, 24.0),
        ("NVIDIA H100 80GB HBM3", 2, 80, 160.0),
        ("NVIDIA GeForce RTX 4060", 1, 8, 8.0),
        ("NVIDIA GeForce RTX 3090", 4, 24, 96.0),
    ],
)
def test_mock_hardware_configurations(monkeypatch, name, count, vram_gb, expected_total):
    settings = mock_settings(
        monkeypatch, MOCK_GPU_NAME=name, MOCK_GPU_COUNT=count, MOCK_GPU_VRAM_GB=vram_gb
    )
    info = detect_hardware(settings)
    assert info.status == "ok"
    assert len(info.gpus) == count
    assert info.gpus[0].name == name
    assert info.gpus[0].vram_total_mb == vram_gb * 1024
    assert info.gpus[0].vram_used_mb == 0
    assert info.total_vram_gb == expected_total
    assert info.error_key is None


def test_mock_defaults(monkeypatch):
    info = detect_hardware(mock_settings(monkeypatch))
    assert info.gpus[0].name == "NVIDIA GeForce RTX 4090"
    assert info.total_vram_gb == 24.0
    assert info.driver_version == "mock"


class FakeNVMLError(Exception):
    def __init__(self, value):
        super().__init__(value)
        self.value = value


def make_fake_pynvml(*, init_error=None, gpus=(), driver="560.35.03"):
    mod = types.ModuleType("pynvml")
    mod.NVMLError = FakeNVMLError
    mod.NVML_ERROR_LIBRARY_NOT_FOUND = 12
    mod.NVML_ERROR_DRIVER_NOT_LOADED = 9

    def nvml_init():
        if init_error is not None:
            raise FakeNVMLError(init_error)

    mod.nvmlInit = nvml_init
    mod.nvmlShutdown = lambda: None
    mod.nvmlSystemGetDriverVersion = lambda: driver
    mod.nvmlDeviceGetCount = lambda: len(gpus)
    mod.nvmlDeviceGetHandleByIndex = lambda i: i
    mod.nvmlDeviceGetName = lambda handle: gpus[handle]["name"]
    mod.nvmlDeviceGetMemoryInfo = lambda handle: types.SimpleNamespace(
        total=gpus[handle]["total_mb"] * 1024 * 1024,
        used=gpus[handle]["used_mb"] * 1024 * 1024,
    )
    mod.NVML_TEMPERATURE_GPU = 0
    mod.nvmlDeviceGetUtilizationRates = lambda handle: types.SimpleNamespace(
        gpu=gpus[handle].get("util", 0), memory=0
    )
    mod.nvmlDeviceGetTemperature = lambda handle, sensor: gpus[handle].get("temp", 0)

    def not_supported(handle):
        raise FakeNVMLError(3)

    mod.nvmlDeviceGetUUID = not_supported
    mod.nvmlDeviceGetPowerUsage = not_supported
    mod.nvmlDeviceGetEnforcedPowerLimit = not_supported
    return mod


def real_settings(monkeypatch):
    monkeypatch.delenv("MOCK_GPU", raising=False)
    return Settings()


def test_nvml_ok_path(monkeypatch):
    fake = make_fake_pynvml(
        gpus=[{"name": "NVIDIA GeForce RTX 4090", "total_mb": 24564, "used_mb": 1200}]
    )
    monkeypatch.setitem(sys.modules, "pynvml", fake)
    info = detect_hardware(real_settings(monkeypatch))
    assert info.status == "ok"
    assert info.driver_version == "560.35.03"
    assert info.gpus[0].vram_total_mb == 24564
    assert info.gpus[0].vram_used_mb == 1200
    assert info.total_vram_gb == 24.0


def test_nvml_driver_not_loaded(monkeypatch):
    monkeypatch.setitem(sys.modules, "pynvml", make_fake_pynvml(init_error=9))
    info = detect_hardware(real_settings(monkeypatch))
    assert info.status == "no_gpu"
    assert info.error_key == DRIVER_MISSING_KEY
    assert info.gpus == []
    assert info.driver_version is None


def test_nvml_library_not_found(monkeypatch):
    monkeypatch.setitem(sys.modules, "pynvml", make_fake_pynvml(init_error=12))
    info = detect_hardware(real_settings(monkeypatch))
    assert info.error_key == DRIVER_MISSING_KEY


def test_nvml_other_init_error(monkeypatch):
    monkeypatch.setitem(sys.modules, "pynvml", make_fake_pynvml(init_error=999))
    info = detect_hardware(real_settings(monkeypatch))
    assert info.status == "no_gpu"
    assert info.error_key == NVML_ERROR_KEY


def test_pynvml_import_missing(monkeypatch):
    monkeypatch.setitem(sys.modules, "pynvml", None)
    info = detect_hardware(real_settings(monkeypatch))
    assert info.status == "no_gpu"
    assert info.error_key == DRIVER_MISSING_KEY


def test_mock_utilization_temperature_defaults(monkeypatch):
    info = detect_hardware(mock_settings(monkeypatch))
    assert info.gpus[0].utilization_pct == 35
    assert info.gpus[0].temperature_c == 45
    assert info.gpus[0].vram_used_mb == 0


def test_mock_metrics_configurable(monkeypatch):
    settings = mock_settings(
        monkeypatch,
        MOCK_GPU_UTILIZATION_PCT=87,
        MOCK_GPU_VRAM_USED_GB=21.3,
        MOCK_GPU_TEMPERATURE_C=64,
    )
    info = detect_hardware(settings)
    assert info.gpus[0].utilization_pct == 87
    assert info.gpus[0].vram_used_mb == int(21.3 * 1024)
    assert info.gpus[0].temperature_c == 64


def test_nvml_utilization_and_temperature(monkeypatch):
    fake = make_fake_pynvml(gpus=[{
        "name": "NVIDIA GeForce RTX 4090",
        "total_mb": 24564, "used_mb": 1200, "util": 87, "temp": 64,
    }])
    monkeypatch.setitem(sys.modules, "pynvml", fake)
    info = detect_hardware(real_settings(monkeypatch))
    assert info.gpus[0].utilization_pct == 87
    assert info.gpus[0].temperature_c == 64


def test_nvml_power_and_uuid(monkeypatch):
    fake = make_fake_pynvml(
        gpus=[{"name": "NVIDIA GeForce RTX 4090", "total_mb": 24564, "used_mb": 0}]
    )
    fake.nvmlDeviceGetUUID = lambda handle: b"GPU-1234-abcd"
    fake.nvmlDeviceGetPowerUsage = lambda handle: 215_500
    fake.nvmlDeviceGetEnforcedPowerLimit = lambda handle: 450_000
    monkeypatch.setitem(sys.modules, "pynvml", fake)
    gpu = detect_hardware(real_settings(monkeypatch)).gpus[0]
    assert gpu.uuid == "GPU-1234-abcd"
    assert gpu.power_w == 215.5
    assert gpu.power_limit_w == 450.0


def test_nvml_power_not_supported_is_null(monkeypatch):
    fake = make_fake_pynvml(
        gpus=[{"name": "NVIDIA GeForce RTX 4090", "total_mb": 24564, "used_mb": 0}]
    )
    monkeypatch.setitem(sys.modules, "pynvml", fake)
    info = detect_hardware(real_settings(monkeypatch))
    assert info.status == "ok"
    gpu = info.gpus[0]
    assert (gpu.uuid, gpu.power_w, gpu.power_limit_w) == (None, None, None)


def test_mock_power_and_uuid_are_null(monkeypatch):
    gpu = detect_hardware(mock_settings(monkeypatch)).gpus[0]
    assert (gpu.uuid, gpu.power_w, gpu.power_limit_w) == (None, None, None)
