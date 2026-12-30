#!/usr/bin/env bash
set -u

TOOLKIT_URL="https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html"
TEST_IMAGE="ubuntu:24.04"
PORT=8000
failed=0

pass() { echo "[PASS] $1${2:+: $2}"; }
fail() { echo "[FAIL] $1: $2"; failed=$((failed + 1)); }
skip() { echo "[SKIP] $1: $2"; }

with_timeout() {
  local seconds=$1
  shift
  if command -v timeout >/dev/null 2>&1; then
    timeout "$seconds" "$@"
  else
    "$@"
  fi
}

docker_ok=0
daemon_ok=0
driver_ok=0

if command -v docker >/dev/null 2>&1; then
  docker_ok=1
  pass "Docker CLI"
else
  fail "Docker CLI" "docker not found. Install Docker Engine: https://docs.docker.com/engine/install/ (On WSL2 with Docker Desktop, enable WSL integration for this distro instead.)"
fi

info_rc=0
if [ "$docker_ok" -eq 1 ]; then
  info_err=$(with_timeout 20 docker info 2>&1 >/dev/null)
  info_rc=$?
fi

if [ "$docker_ok" -eq 0 ]; then
  skip "Docker daemon" "needs Docker CLI"
elif [ "$info_rc" -eq 0 ]; then
  daemon_ok=1
  pass "Docker daemon"
elif [ "$info_rc" -eq 124 ]; then
  fail "Docker daemon" "docker info did not respond within 20 seconds. Check that the Docker daemon is healthy (sudo systemctl status docker)."
elif echo "$info_err" | grep -qi "permission denied"; then
  fail "Docker daemon" "permission denied. Add your user to the docker group (sudo usermod -aG docker \$USER), then log in again."
else
  fail "Docker daemon" "the Docker daemon is not running. Start it (sudo systemctl start docker; rootless Docker: systemctl --user start docker). On WSL2, enable WSL integration in Docker Desktop."
fi

if [ "$docker_ok" -eq 0 ]; then
  skip "Docker Compose v2" "needs Docker CLI"
elif compose_version=$(docker compose version --short 2>/dev/null); then
  if [[ "$compose_version" =~ ^v?([0-9]+)\.([0-9]+) ]] &&
    { [ "${BASH_REMATCH[1]}" -lt 2 ] || { [ "${BASH_REMATCH[1]}" -eq 2 ] && [ "${BASH_REMATCH[2]}" -lt 30 ]; }; }; then
    fail "Docker Compose v2" "version $compose_version is too old; docker-compose.yml needs 2.30 or later. Update the Compose plugin: https://docs.docker.com/compose/install/"
  else
    pass "Docker Compose v2"
  fi
else
  fail "Docker Compose v2" "'docker compose' is not available. Install the Compose plugin: https://docs.docker.com/compose/install/"
fi

if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
  driver_ok=1
  pass "NVIDIA driver"
else
  fail "NVIDIA driver" "nvidia-smi failed. Install the NVIDIA driver for your GPU and reboot."
fi

if [ "$docker_ok" -eq 0 ] || [ "$daemon_ok" -eq 0 ] || [ "$driver_ok" -eq 0 ]; then
  skip "NVIDIA Container Toolkit" "needs Docker daemon and NVIDIA driver"
else
  echo "Checking GPU access in a container (pulls $TEST_IMAGE on first run)..."
  if ! docker image inspect "$TEST_IMAGE" >/dev/null 2>&1 && ! with_timeout 300 docker pull -q "$TEST_IMAGE" >/dev/null 2>&1; then
    fail "NVIDIA Container Toolkit" "cannot pull $TEST_IMAGE to test GPU access. Check the network or proxy settings for Docker, then run this script again."
  elif with_timeout 120 docker run --rm --gpus all "$TEST_IMAGE" nvidia-smi >/dev/null 2>&1; then
    pass "NVIDIA Container Toolkit"
  else
    fail "NVIDIA Container Toolkit" "containers cannot use the GPU. Install and configure the NVIDIA Container Toolkit: $TOOLKIT_URL"
  fi
fi

if ! command -v ss >/dev/null 2>&1; then
  skip "Port $PORT" "ss not found, cannot check"
elif [ -z "$(ss -ltnH "sport = :$PORT" 2>/dev/null)" ]; then
  pass "Port $PORT"
elif [ "$daemon_ok" -eq 0 ]; then
  fail "Port $PORT" "port $PORT is in use; cannot tell whether it is vLLM-WebUI because the Docker daemon check failed."
elif [ -n "$(docker ps -q --filter "publish=$PORT" --filter label=com.docker.compose.service=webui 2>/dev/null)" ]; then
  pass "Port $PORT" "vLLM-WebUI is already running"
else
  fail "Port $PORT" "port $PORT is in use by another program. Stop it before running docker compose up."
fi

if [ "$failed" -eq 0 ]; then
  echo "All checks passed."
  exit 0
fi
echo "$failed check(s) failed."
exit 1
