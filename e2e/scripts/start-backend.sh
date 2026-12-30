#!/bin/sh
# Backend for E2E only: clears the data directory on every start so runs begin with an empty DB
# (first-time setup). This is done here, not in globalSetup, because webServer starts first.
set -e
E2E_DIR=$(cd "$(dirname "$0")/.." && pwd)
BACKEND_DIR="$E2E_DIR/../backend"
DATA="$E2E_DIR/.e2e-data"

rm -rf "$DATA"
mkdir -p "$DATA/models"

export DATA_DIR="$DATA"
export MODELS_DIR="$DATA/models"
export STATIC_DIR="$E2E_DIR/../web/dist"
export RECIPES_FILE="$E2E_DIR/../data/recipes/recipes-v2.json"
export MOCK_GPU=1
export MOCK_MODEL_DOWNLOADS=1
export VLLM_IMAGE_OVERRIDE=vllm-webui-stub:e2e
# Isolated from a local development instance: the managed label and port range both differ, so
# reconciliation never removes the other instance's containers.
export DOCKER_MANAGED_LABEL=vllm-webui-e2e
export DEPLOY_PORT_MIN=8300
export DEPLOY_PORT_MAX=8399
export DEPLOY_HEALTH_POLL_SECONDS=0.5

# Migrations must run in backend/ (paths in alembic.ini are relative to it). They read only
# DATA_DIR, which is set above.
(cd "$BACKEND_DIR" && uv run alembic upgrade head)

# Settings reads .env from the cwd. Starting in the data directory, which has no .env, keeps the
# developer's backend/.env out entirely.
cd "$DATA"
exec uv run --project "$BACKEND_DIR" uvicorn --app-dir "$BACKEND_DIR" app.main:app --host 127.0.0.1 --port 8765
