import os
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "check-host.sh")
TOOLKIT_URL = "https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html"
SYSTEM_TOOLS = ["bash", "grep", "cat"]


def docker_with(**overrides):
    cases = {
        "info": "exit 0",
        "compose": "exit 0",
        "image": "exit 0",
        "pull": "exit 0",
        "run": "exit 0",
        "ps": "exit 0",
    }
    cases.update(overrides)
    body = "\n".join(f"  {k}) {v} ;;" for k, v in cases.items())
    return f'case "$1" in\n{body}\nesac\nexit 0\n'


ALL_OK = {
    "docker": docker_with(),
    "nvidia-smi": "exit 0",
    "ss": "exit 0",
}

LABELS = [
    "Docker CLI",
    "Docker daemon",
    "Docker Compose v2",
    "NVIDIA driver",
    "NVIDIA Container Toolkit",
    "Port 8000",
]
DAEMON_DOWN = "echo 'Cannot connect to the Docker daemon' >&2; exit 1"
PERMISSION_DENIED = "echo 'permission denied while trying to connect' >&2; exit 1"
NO_GPU_IN_CONTAINER = "echo 'could not select device driver' >&2; exit 125"


def run_check(fakes):
    with tempfile.TemporaryDirectory() as tmp:
        bindir = os.path.join(tmp, "bin")
        os.mkdir(bindir)
        for tool in SYSTEM_TOOLS:
            os.symlink(shutil.which(tool), os.path.join(bindir, tool))
        for name, body in fakes.items():
            path = os.path.join(bindir, name)
            with open(path, "w") as f:
                f.write("#!/bin/bash\n" + body + "\n")
            os.chmod(path, 0o755)
        return subprocess.run(
            ["/bin/bash", SCRIPT],
            env={"PATH": bindir},
            capture_output=True,
            text=True,
        )


def line(out, label):
    for row in out.splitlines():
        if row.split("] ", 1)[-1].startswith(label):
            return row
    raise AssertionError(f"no line for {label!r} in:\n{out}")


class CheckHostTest(unittest.TestCase):
    def test_all_ok(self):
        r = run_check(ALL_OK)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for label in LABELS:
            self.assertTrue(line(r.stdout, label).startswith("[PASS]"), r.stdout)
        self.assertIn("All checks passed.", r.stdout)

    def test_missing_docker_skips_dependent_checks(self):
        fakes = {k: v for k, v in ALL_OK.items() if k != "docker"}
        r = run_check(fakes)
        self.assertEqual(r.returncode, 1)
        self.assertTrue(line(r.stdout, "Docker CLI").startswith("[FAIL]"))
        self.assertIn("https://docs.docker.com/engine/install/", line(r.stdout, "Docker CLI"))
        for label in ["Docker daemon", "Docker Compose v2", "NVIDIA Container Toolkit"]:
            self.assertTrue(line(r.stdout, label).startswith("[SKIP]"), r.stdout)
        self.assertIn("1 check(s) failed.", r.stdout)

    def test_daemon_down(self):
        fakes = dict(ALL_OK, docker=docker_with(info=DAEMON_DOWN))
        r = run_check(fakes)
        row = line(r.stdout, "Docker daemon")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("not running", row)
        self.assertIn("WSL2", row)
        self.assertTrue(line(r.stdout, "NVIDIA Container Toolkit").startswith("[SKIP]"))
        self.assertEqual(r.returncode, 1)

    def test_permission_denied_is_not_reported_as_daemon_down(self):
        fakes = dict(ALL_OK, docker=docker_with(info=PERMISSION_DENIED))
        r = run_check(fakes)
        row = line(r.stdout, "Docker daemon")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("docker group", row)
        self.assertNotIn("not running", row)

    def test_compose_v1_only(self):
        fakes = dict(ALL_OK, docker=docker_with(compose="exit 1"))
        r = run_check(fakes)
        row = line(r.stdout, "Docker Compose v2")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("https://docs.docker.com/compose/install/", row)
        self.assertTrue(line(r.stdout, "NVIDIA Container Toolkit").startswith("[PASS]"))
        self.assertEqual(r.returncode, 1)

    def test_compose_too_old_for_the_gpus_setting(self):
        for version in ["2.29.7", "v2.5.0"]:
            fakes = dict(ALL_OK, docker=docker_with(compose=f"echo {version}"))
            r = run_check(fakes)
            row = line(r.stdout, "Docker Compose v2")
            self.assertTrue(row.startswith("[FAIL]"), row)
            self.assertIn("2.30", row)
            self.assertEqual(r.returncode, 1)

    def test_compose_new_enough_for_the_gpus_setting(self):
        for version in ["2.30.0", "v2.40.3-desktop.1", "5.5.0"]:
            fakes = dict(ALL_OK, docker=docker_with(compose=f"echo {version}"))
            r = run_check(fakes)
            self.assertTrue(line(r.stdout, "Docker Compose v2").startswith("[PASS]"), r.stdout)

    def test_driver_missing_skips_toolkit(self):
        fakes = {k: v for k, v in ALL_OK.items() if k != "nvidia-smi"}
        r = run_check(fakes)
        row = line(r.stdout, "NVIDIA driver")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("NVIDIA driver", row.split(":", 1)[1])
        self.assertTrue(line(r.stdout, "NVIDIA Container Toolkit").startswith("[SKIP]"))

    def test_toolkit_missing_with_working_driver(self):
        fakes = dict(ALL_OK, docker=docker_with(run=NO_GPU_IN_CONTAINER))
        r = run_check(fakes)
        row = line(r.stdout, "NVIDIA Container Toolkit")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn(TOOLKIT_URL, row)
        self.assertIn("pulls ubuntu:24.04 on first run", r.stdout)
        self.assertEqual(r.returncode, 1)

    def test_pull_failure_is_not_reported_as_toolkit_problem(self):
        fakes = dict(
            ALL_OK,
            docker=docker_with(image="exit 1", pull="echo 'dial tcp: lookup' >&2; exit 1"),
        )
        r = run_check(fakes)
        row = line(r.stdout, "NVIDIA Container Toolkit")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("cannot pull ubuntu:24.04", row)
        self.assertNotIn(TOOLKIT_URL, row)
        self.assertEqual(r.returncode, 1)

    def test_missing_docker_mentions_wsl_integration(self):
        fakes = {k: v for k, v in ALL_OK.items() if k != "docker"}
        r = run_check(fakes)
        self.assertIn("enable WSL integration", line(r.stdout, "Docker CLI"))

    def test_daemon_down_mentions_rootless_docker(self):
        fakes = dict(ALL_OK, docker=docker_with(info=DAEMON_DOWN))
        r = run_check(fakes)
        self.assertIn("systemctl --user start docker", line(r.stdout, "Docker daemon"))

    def test_hung_daemon_is_reported_as_not_responding(self):
        fakes = dict(ALL_OK, timeout="exit 124")
        r = run_check(fakes)
        row = line(r.stdout, "Docker daemon")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("did not respond", row)
        self.assertNotIn("not running", row)
        self.assertEqual(r.returncode, 1)

    def test_port_busy_without_daemon_access_does_not_blame_other_program(self):
        fakes = dict(
            ALL_OK,
            ss="echo 'LISTEN 0 4096 0.0.0.0:8000 0.0.0.0:*'",
            docker=docker_with(info=PERMISSION_DENIED),
        )
        r = run_check(fakes)
        row = line(r.stdout, "Port 8000")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("cannot tell whether it is vLLM-WebUI", row)
        self.assertNotIn("another program", row)

    def test_port_in_use_by_other_program(self):
        fakes = dict(ALL_OK, ss="echo 'LISTEN 0 4096 0.0.0.0:8000 0.0.0.0:*'")
        r = run_check(fakes)
        row = line(r.stdout, "Port 8000")
        self.assertTrue(row.startswith("[FAIL]"))
        self.assertIn("in use", row)
        self.assertEqual(r.returncode, 1)

    def test_port_held_by_webui_counts_as_installed(self):
        fakes = dict(
            ALL_OK,
            ss="echo 'LISTEN 0 4096 0.0.0.0:8000 0.0.0.0:*'",
            docker=docker_with(ps="echo 3f2a1b"),
        )
        r = run_check(fakes)
        row = line(r.stdout, "Port 8000")
        self.assertTrue(row.startswith("[PASS]"))
        self.assertIn("already running", row)
        self.assertEqual(r.returncode, 0)

    def test_missing_ss_skips_port_check(self):
        fakes = {k: v for k, v in ALL_OK.items() if k != "ss"}
        r = run_check(fakes)
        self.assertTrue(line(r.stdout, "Port 8000").startswith("[SKIP]"))
        self.assertEqual(r.returncode, 0)

    def test_script_is_executable(self):
        self.assertTrue(os.access(SCRIPT, os.X_OK))


if __name__ == "__main__":
    unittest.main()
