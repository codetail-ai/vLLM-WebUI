import asyncio
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import docker
import pytest
from conftest import TEST_MANAGED_LABEL

from app.benchmarks import runner
from app.config import Settings
from app.deployments import docker_ops


def _settings(tmp_path, monkeypatch, **env):
    monkeypatch.setenv("MODELS_DIR", str(tmp_path / "models"))
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    return Settings()


def test_model_mount_under_models_dir_bind_mode(tmp_path, monkeypatch):
    settings = _settings(tmp_path, monkeypatch)
    dest = settings.models_dir / "qwen" / "q3" / "default"
    mount, container_path = docker_ops.model_mount(settings, str(dest))
    assert mount["Target"] == "/models"
    assert mount["Type"] == "bind"
    assert mount["ReadOnly"] is True
    assert mount["Source"] == str(settings.models_dir.resolve())
    assert container_path == "/models/qwen/q3/default"


def test_model_mount_under_models_dir_volume_mode(tmp_path, monkeypatch):
    settings = _settings(tmp_path, monkeypatch, MODELS_VOLUME="vllm-webui-models")
    dest = settings.models_dir / "qwen" / "q3" / "default"
    mount, container_path = docker_ops.model_mount(settings, str(dest))
    assert mount["Type"] == "volume"
    assert mount["ReadOnly"] is True
    assert mount["Source"] == "vllm-webui-models"
    assert container_path == "/models/qwen/q3/default"


def test_model_mount_outside_models_dir_binds_readonly(tmp_path, monkeypatch):
    settings = _settings(tmp_path, monkeypatch)
    outside = tmp_path / "elsewhere" / "model"
    mount, container_path = docker_ops.model_mount(settings, str(outside))
    assert mount["Target"] == "/localmodel"
    assert mount["ReadOnly"] is True
    assert container_path == "/localmodel"


def test_listings_tolerate_containers_that_vanish_midway(tmp_path, monkeypatch):
    class Vanishing:
        def list(self, **kwargs):
            if not kwargs.get("ignore_removed"):
                raise docker.errors.NotFound("gone")
            return []

    cli = SimpleNamespace(containers=Vanishing())
    settings = _settings(tmp_path, monkeypatch)
    assert docker_ops.used_host_ports(cli) == set()
    assert docker_ops.used_container_names(cli) == set()
    assert docker_ops.list_managed_containers(cli, settings) == []
    assert runner.list_benchmark_containers(cli, settings) == []


class _EndlessPull(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self):
        self.send_response(200)
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        self.server.pulling.set()
        try:
            while True:
                line = b'{"status":"Downloading"}\r\n'
                self.wfile.write(b"%x\r\n%s\r\n" % (len(line), line))
                time.sleep(0.01)
        except OSError:
            self.close_connection = True
            self.server.disconnected.set()

    def log_message(self, *args):
        pass


def test_cancelling_a_pull_disconnects_from_the_daemon():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _EndlessPull)
    server.pulling, server.disconnected = threading.Event(), threading.Event()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cli = docker.DockerClient(base_url=f"tcp://127.0.0.1:{server.server_port}", version="1.41")

    async def scenario():
        task = asyncio.create_task(docker_ops.pull_image(cli, "repo/image:tag"))
        assert await asyncio.to_thread(server.pulling.wait, 5)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert await asyncio.to_thread(server.disconnected.wait, 5)

    try:
        asyncio.run(scenario())
    finally:
        server.shutdown()
        server.server_close()


def test_pull_that_leaves_no_image_is_an_error():
    def _missing(tag):
        raise docker.errors.ImageNotFound(tag)

    cli = SimpleNamespace(
        api=SimpleNamespace(pull=lambda *args, **kwargs: iter([{"error": "denied"}])),
        images=SimpleNamespace(get=_missing),
    )
    with pytest.raises(docker.errors.ImageNotFound):
        asyncio.run(docker_ops.pull_image(cli, "repo/image:tag"))


def test_container_lifecycle_roundtrip(
    tmp_path, monkeypatch, docker_client, stub_image, clean_containers
):
    settings = _settings(tmp_path, monkeypatch, MOCK_GPU="1")
    (settings.models_dir / "m").mkdir(parents=True)
    mount, model_path = docker_ops.model_mount(settings, str(settings.models_dir / "m"))
    cid = docker_ops.create_container(
        docker_client, settings,
        deployment_id="test-dep", name="vllm-webui-test-dep", image_tag=stub_image,
        command=["--model", model_path, "--api-key", "k"],
        environment={}, host_port=18142, gpu_indices=[0], mount=mount,
    )
    container = docker_client.containers.get(cid)
    assert container.labels["managed-by"] == TEST_MANAGED_LABEL
    assert container.labels["deployment-id"] == "test-dep"
    assert container.attrs["HostConfig"]["RestartPolicy"]["Name"] == "unless-stopped"
    assert docker_ops.container_restart_count(docker_client, cid) == 0

    assert 18142 in docker_ops.used_host_ports(docker_client)
    assert "vllm-webui-test-dep" in docker_ops.used_container_names(docker_client)

    docker_ops.start_container(docker_client, cid)
    status, _ = docker_ops.container_state(docker_client, cid)
    assert status == docker_ops.ContainerState.RUNNING
    assert docker_ops.container_ip(docker_client, cid) != ""

    docker_ops.stop_and_remove(docker_client, cid)
    docker_ops.stop_and_remove(docker_client, cid)


def test_tail_logs_can_leave_out_the_run_docker_started_after_a_crash(
    docker_client, stub_image, clean_containers
):
    script = (
        "if [ -f /tmp/crashed ]; then echo second run; sleep 60; fi; "
        "touch /tmp/crashed; echo root cause; exit 1"
    )
    container = docker_client.containers.run(
        stub_image, entrypoint=["sh", "-c", script], detach=True,
        labels={"managed-by": TEST_MANAGED_LABEL},
        restart_policy={"Name": "unless-stopped"},
    )
    deadline = time.monotonic() + 20
    while "second run" not in docker_ops.tail_logs(docker_client, container.id, lines=200):
        assert time.monotonic() < deadline
        time.sleep(0.1)

    crashed = docker_ops.tail_logs(
        docker_client, container.id, lines=200, skip_restarted_run=True
    )
    assert crashed == "root cause\n"

    container.kill()
    container.wait()
    stopped = docker_ops.tail_logs(
        docker_client, container.id, lines=200, skip_restarted_run=True
    )
    assert "second run" in stopped


def test_container_restart_count_missing_container_is_zero(docker_client):
    assert docker_ops.container_restart_count(docker_client, "vllm-webui-missing-cid") == 0


def test_image_exists(docker_client, stub_image):
    assert docker_ops.image_exists(docker_client, stub_image) is True
    assert docker_ops.image_exists(docker_client, "vllm-webui/definitely-missing:none") is False


def test_local_image_tags_keeps_only_tags_of_the_repo():
    captured = {}

    class _Image:
        def __init__(self, tags):
            self.tags = tags

    class _Images:
        def list(self, name):
            captured["name"] = name
            return [
                _Image(["vllm/vllm-openai:v0.25.0", "mirror.local/vllm/vllm-openai:v0.9.0"]),
                _Image(["vllm/vllm-openai:latest"]),
                _Image([]),
            ]

    cli = type("Cli", (), {"images": _Images()})()
    assert docker_ops.local_image_tags(cli, "vllm/vllm-openai") == {"v0.25.0", "latest"}
    assert captured["name"] == "vllm/vllm-openai"


def test_iter_log_entries_reassembles_line_split_across_chunks():
    chunks = [b"key=SECRET", b"TOKEN done\n"]
    lines = [line for _, line in docker_ops.iter_log_entries(iter(chunks))]
    assert lines == ["key=SECRETTOKEN done"]


def test_iter_log_entries_flushes_trailing_line_without_newline():
    chunks = [b"line one\n", b"tail-no-newline"]
    lines = [line for _, line in docker_ops.iter_log_entries(iter(chunks))]
    assert lines == ["line one", "tail-no-newline"]


def test_iter_log_entries_skips_empty_lines():
    chunks = [b"a\n\n\nb\n"]
    lines = [line for _, line in docker_ops.iter_log_entries(iter(chunks))]
    assert lines == ["a", "b"]


def test_iter_log_entries_reassembles_multibyte_char_split_across_chunks():
    chunks = ["ok é".encode()[:4], "ok é".encode()[4:] + b"\n"]
    lines = [line for _, line in docker_ops.iter_log_entries(iter(chunks))]
    assert lines == ["ok é"]


def test_iter_log_entries_splits_carriage_return_progress_lines():
    chunks = [b"Loading: 10%\r", b"Loading: 50%\rLoading: 100%\nDone\n"]
    lines = [line for _, line in docker_ops.iter_log_entries(iter(chunks))]
    assert lines == ["Loading: 10%", "Loading: 50%", "Loading: 100%", "Done"]


def test_iter_die_events_forwards_since():
    captured = {}

    class _Cli:
        def events(self, decode, filters, since=None):
            captured["since"] = since
            captured["filters"] = filters
            return iter([])

    list(docker_ops.iter_die_events(_Cli(), Settings(), since=123.0))
    assert captured["since"] == 123.0
    assert captured["filters"]["event"] == "die"


def test_iter_die_events_without_since_omits_param():
    captured = {}

    class _Cli:
        def events(self, decode, filters, since=None):
            captured["since"] = since
            return iter([])

    list(docker_ops.iter_die_events(_Cli(), Settings()))
    assert captured["since"] is None


def test_iter_die_events_filters_by_configured_label(monkeypatch):
    monkeypatch.setenv("DOCKER_MANAGED_LABEL", "custom-label")
    captured = {}

    class _Cli:
        def events(self, decode, filters, since=None):
            captured["filters"] = filters
            return iter([])

    list(docker_ops.iter_die_events(_Cli(), Settings()))
    assert captured["filters"]["label"] == "managed-by=custom-label"


def test_list_managed_containers_filters_by_configured_label(monkeypatch):
    monkeypatch.setenv("DOCKER_MANAGED_LABEL", "custom-label")
    captured = {}

    class _Containers:
        def list(self, all, filters, ignore_removed):
            captured["filters"] = filters
            return []

    class _Cli:
        containers = _Containers()

    assert docker_ops.list_managed_containers(_Cli(), Settings()) == []
    assert captured["filters"] == {"label": "managed-by=custom-label"}


def test_managed_label_defaults_to_vllm_webui(monkeypatch):
    monkeypatch.delenv("DOCKER_MANAGED_LABEL")
    assert Settings(_env_file=None).docker_managed_label == "vllm-webui"


def test_iter_log_entries_handles_mixed_separators():
    from app.deployments import docker_ops
    chunks = [b"line1\r\npar", "tial\rline3-é".encode()[:-1],
              "line3-é".encode()[-1:] + b"\n"]
    assert [line for _, line in docker_ops.iter_log_entries(iter(chunks))] == [
        "line1", "partial", "line3-é",
    ]


def test_open_log_stream_asks_docker_for_timestamps():
    captured = {}

    class _Container:
        def logs(self, **kwargs):
            captured.update(kwargs)
            return iter([])

    cli = type("Cli", (), {})()
    cli.containers = type("C", (), {"get": staticmethod(lambda cid: _Container())})()
    docker_ops.open_log_stream(cli, "cid")
    assert captured == {"stream": True, "follow": True, "timestamps": True}


def test_iter_log_entries_uses_the_time_docker_recorded():
    chunks = [
        b"2026-12-20T17:40:29.123456789Z first\n",
        b"2026-12-20T17:43:23.5Z second\n",
        b"2026-12-20T17:43:24Z \n",
    ]
    assert list(docker_ops.iter_log_entries(iter(chunks))) == [
        (1797788429, "first"), (1797788603, "second"),
    ]


def test_iter_log_entries_carriage_return_segments_keep_the_line_time():
    chunks = [b"2026-12-20T17:40:29Z Loading: 10%\rLoading: 100%\n"]
    assert list(docker_ops.iter_log_entries(iter(chunks))) == [
        (1797788429, "Loading: 10%"), (1797788429, "Loading: 100%"),
    ]


def test_iter_log_entries_drops_the_timestamp_docker_adds_to_each_part_of_a_long_line():
    chunks = [
        b"2026-12-20T17:40:29Z key=sk-sec",
        b"2026-12-20T17:40:30Z ret-123\n",
        b"2026-12-20T17:43:23Z next\n",
    ]
    assert list(docker_ops.iter_log_entries(iter(chunks))) == [
        (1797788429, "key=sk-secret-123"), (1797788603, "next"),
    ]


def test_health_timeout_error_key():
    from app.deployments import errors
    assert errors.HEALTH_TIMEOUT == "deployments.error.health_timeout"


def test_container_pids_and_args_reads_top_pid_column():
    import types

    container = types.SimpleNamespace(
        top=lambda: {
            "Titles": ["UID", "PID", "PPID", "CMD"],
            "Processes": [["root", "4101", "1", "python"], ["root", "4120", "4101", "worker"]],
        },
        attrs={"Args": ["--model", "/models/x", "--gpu-memory-utilization", "0.8"]},
    )
    cli = types.SimpleNamespace(containers=types.SimpleNamespace(get=lambda cid: container))
    pids, args = docker_ops.container_pids_and_args(cli, "c1")
    assert pids == {4101, 4120}
    assert args[-1] == "0.8"
