import sys
import types

from test_hardware_service import FakeNVMLError, make_fake_pynvml, real_settings

from app.config import Settings
from app.hardware import processes
from app.hardware.service import GpuInfo, HardwareInfo

MIB = 1024 * 1024


def _proc(pid, used_mb):
    return types.SimpleNamespace(pid=pid, usedGpuMemory=None if used_mb is None else used_mb * MIB)


def _fake_with_procs(procs_by_gpu):
    fake = make_fake_pynvml(
        gpus=[{"name": "g", "total_mb": 24576, "used_mb": 0} for _ in procs_by_gpu]
    )

    def running(handle):
        procs = procs_by_gpu[handle]
        if isinstance(procs, Exception):
            raise procs
        return procs

    fake.nvmlDeviceGetComputeRunningProcesses = running
    return fake


def _hardware(*totals_mb):
    gpus = [
        GpuInfo(index=i, name="g", vram_total_mb=t, vram_used_mb=0, utilization_pct=0,
                temperature_c=0)
        for i, t in enumerate(totals_mb)
    ]
    return HardwareInfo(status="ok", gpus=gpus, total_vram_gb=0, driver_version="x",
                        error_key=None)


def test_gpu_process_memory_reads_pids_per_gpu(monkeypatch):
    fake = _fake_with_procs([[_proc(10, 1000), _proc(11, None)], [_proc(20, 2048)]])
    monkeypatch.setitem(sys.modules, "pynvml", fake)
    assert processes.gpu_process_memory(real_settings(monkeypatch)) == {
        0: {10: 1000}, 1: {20: 2048},
    }


def test_gpu_process_memory_skips_gpu_that_refuses(monkeypatch):
    fake = _fake_with_procs([FakeNVMLError(3), [_proc(20, 512)]])
    monkeypatch.setitem(sys.modules, "pynvml", fake)
    assert processes.gpu_process_memory(real_settings(monkeypatch)) == {1: {20: 512}}


def test_gpu_process_memory_none_without_nvml(monkeypatch):
    monkeypatch.setitem(sys.modules, "pynvml", None)
    assert processes.gpu_process_memory(real_settings(monkeypatch)) is None


def test_gpu_process_memory_none_in_mock_mode(monkeypatch):
    monkeypatch.setenv("MOCK_GPU", "1")
    assert processes.gpu_process_memory(Settings()) is None


def test_usage_by_gpu_sums_container_pids_only():
    procs = {0: {10: 1000, 11: 500, 99: 4000}, 1: {12: 300}}
    assert processes.usage_by_gpu(procs, {10, 11, 12}, [0, 1]) == {0: 1500, 1: 300}


def test_usage_by_gpu_unknown_when_a_gpu_unreadable():
    assert processes.usage_by_gpu({0: {10: 1}}, {10}, [0, 1]) is None
    assert processes.usage_by_gpu(None, {10}, [0]) is None


def test_usage_by_gpu_unknown_when_nvml_lists_no_process():
    assert processes.usage_by_gpu({0: {}}, {10}, [0]) is None


def test_utilization_from_args():
    assert processes.utilization_from_args(["--gpu-memory-utilization", "0.5"]) == 0.5
    assert processes.utilization_from_args(["x", "--gpu-memory-utilization=0.7"]) == 0.7
    assert processes.utilization_from_args(["--max-model-len", "4096"]) == 0.92


def test_measure_combines_nvml_and_container(monkeypatch):
    monkeypatch.setattr(processes, "gpu_process_memory", lambda s: {0: {10: 9216}, 1: {11: 9216}})
    monkeypatch.setattr(
        processes, "_container_pids_and_args",
        lambda cid: ({10, 11}, ["--gpu-memory-utilization", "0.5"]),
    )
    out = processes.measure(Settings(), _hardware(24576, 24576), [("d1", "c1", [0, 1])])
    assert out["d1"].used_gb == 18.0
    assert out["d1"].allocated_gb == 24.0
    assert out["d1"].used_mb_by_gpu == {0: 9216, 1: 9216}
    assert out["d1"].allocated_mb_by_gpu == {0: 12288, 1: 12288}


def test_measure_container_unreachable_gives_nulls(monkeypatch):
    monkeypatch.setattr(processes, "gpu_process_memory", lambda s: {0: {10: 1}})

    def boom(cid):
        raise RuntimeError("docker down")

    monkeypatch.setattr(processes, "_container_pids_and_args", boom)
    out = processes.measure(Settings(), _hardware(24576), [("d1", "c1", [0])])
    assert out["d1"].used_gb is None
    assert out["d1"].allocated_gb is None


def test_measure_mock_gpu_allocated_only(monkeypatch):
    monkeypatch.setattr(processes, "gpu_process_memory", lambda s: None)
    monkeypatch.setattr(processes, "_container_pids_and_args", lambda cid: (set(), []))
    out = processes.measure(Settings(), _hardware(24576), [("d1", "c1", [0])])
    assert out["d1"].used_gb is None
    assert out["d1"].allocated_gb == 22.1


def test_utilization_from_args_uses_the_value_vllm_applies():
    args = ["--gpu-memory-utilization", "0.9", "--gpu-memory-utilization", "0.95"]
    assert processes.utilization_from_args(args) == 0.95
