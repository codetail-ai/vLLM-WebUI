# vLLM-WebUI

**Self-hosted web UI for deploying and running LLMs with [vLLM](https://github.com/vllm-project/vllm).**

[![CI](https://github.com/codetail-ai/vLLM-WebUI/actions/workflows/ci.yml/badge.svg)](https://github.com/codetail-ai/vLLM-WebUI/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.12-blue.svg)](backend/pyproject.toml)
[![Node](https://img.shields.io/badge/node-24-green.svg)](web/package.json)

English | [繁體中文](README.zh-TW.md)

vLLM-WebUI turns a GPU host into a self-service LLM serving platform. Pick a model from the
official vLLM Recipes catalog, download the weights, and launch an OpenAI-compatible endpoint
from your browser. Everything runs on your own hardware.

![Dashboard showing GPU usage and a running Qwen3.8-27B deployment](.github/images/dashboard.png)

> **Status:** v0.1.0. The API and database schema can change between minor versions until 1.0.

## Features

- **Recipe catalog** — the official [vLLM Recipes](https://github.com/vllm-project/recipes),
  checked against your GPU's VRAM. Any HuggingFace or ModelScope repo, or a local directory, can
  be added as a custom entry.
- **Model download** — from HuggingFace or ModelScope, with live progress, a queue, and SHA-256
  verification.
- **One-click deployment** — runs the official vLLM Docker image and handles GPUs, ports, and
  API keys for you.
- **Lifecycle management** — stop, start, edit parameters, roll back, and regenerate API keys.
- **Playground** — streaming chat against any running deployment.
- **Monitoring** — GPU and per-deployment metrics (TPS, TTFT, KV cache) on a live dashboard.
- **Performance testing** — load tests with [GuideLLM](https://github.com/vllm-project/guidellm).
- **Plain-language errors** — common failures come with an explanation and a next step.

## Quick start

You need a Linux host (or Windows with WSL2) with an NVIDIA GPU, Docker Engine, Docker Compose
2.30 or later, and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
git clone https://github.com/codetail-ai/vLLM-WebUI.git
cd vLLM-WebUI
./scripts/check-host.sh
docker compose up -d
```

`check-host.sh` checks Docker, Compose v2, the NVIDIA driver, the NVIDIA Container Toolkit, and
that port 8000 is free. It only reports problems and doesn't fix them. The one thing it leaves
behind is the small `ubuntu:24.04` image, pulled on the first run to test GPU access from a
container.

Open <http://localhost:8000> and create the admin account right away. Until you do, anyone who can
reach port 8000 can create it and take control of the host.

> [!WARNING]
> The backend mounts the Docker socket, so anyone who can sign in to the web UI can run
> containers as root on the host. Run it on a trusted network only. See [SECURITY.md](SECURITY.md).

The web UI listens on port 8000 on all network interfaces, and deployments use ports 8100–8199.
Use a firewall to limit who can reach them.

### Troubleshooting

Each `[FAIL]` line from `check-host.sh` says what to fix. The most common ones:

- **Docker daemon: permission denied**: add your user to the `docker` group, then log out and in.
- **NVIDIA Container Toolkit**: the driver works but containers can't see the GPU. Install the
  toolkit and run `sudo nvidia-ctk runtime configure --runtime=docker`, then restart Docker.
- **WSL2**: install the NVIDIA driver on Windows, not inside WSL, and enable WSL integration in
  Docker Desktop.

## Local development

You don't need a GPU for development. Mock mode simulates the GPU and downloads, and a stub
image stands in for vLLM.

### Prerequisites

- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- Node.js 24
- Docker (only to run deployments or the end-to-end tests)

### Run the backend

```bash
cd backend
cp .env.example .env               # then set MOCK_GPU=true and MOCK_MODEL_DOWNLOADS=true
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
```

The backend stores its SQLite database in `backend/data-dev/app.db`. To start over, stop the
backend, delete `backend/data-dev/`, and run the migration again.

### Run the frontend

In a second terminal:

```bash
cd web
npm install
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` to the backend on port 8000.

### Deploy without a GPU

To run the full deployment flow, build the stub vLLM image and tell the backend to use it:

```bash
docker build -t vllm-webui-stub:test docker/stub-vllm
```

Then add `VLLM_IMAGE_OVERRIDE=vllm-webui-stub:test` to `backend/.env` and restart the backend.

## Debugging

- **VS Code** — `.vscode/launch.json` provides `Backend: FastAPI (uvicorn)`,
  `Frontend: Vite dev server`, `Frontend: Chrome`, and combined `Fullstack: …` configurations.
  Open **Run and Debug**, pick one, and set breakpoints in `backend/app` or `web/src`.
- **Backend logs** — add `--log-level debug` to the `uvicorn` command.
- **API** — browse and call the API at <http://localhost:8000/docs>. Sign in through the UI
  first; every endpoint except `/api/health` and `/api/auth/status`, `/api/auth/setup`, and
  `/api/auth/login` needs a session.
- **Deployment containers** — the backend labels every container it manages with
  `managed-by=vllm-webui` and names it `vllm-MODEL_NAME`:

  ```bash
  docker ps --filter label=managed-by=vllm-webui
  docker logs -f CONTAINER_NAME
  ```

- **Docker Compose stack** — `docker compose logs -f webui` shows the backend log.
- **End-to-end tests** — Playwright saves a trace for each failed test. See
  [e2e/README.md](e2e/README.md#debugging).

## Testing

CI runs the following checks. Run them before you open a pull request:

```bash
(cd backend && uv run ruff check . && uv run ruff check --config pyproject.toml ../scripts && uv run pytest)
(cd web && npm run lint && npm test && npm run build)
(cd tools/recipe-sync && uv run ruff check . && uv run pytest)
(cd docker/stub-vllm && uv run pytest)
python3 -m unittest discover -s scripts -p 'test_*.py'
python3 scripts/check_no_comments.py
docker build -f docker/Dockerfile . && docker build docker/stub-vllm
(cd e2e && npm ci && npx playwright install chromium && npm test)    # needs Docker on a Linux host
```

Check frontend types with `npm run build`, not `tsc --noEmit`. `web/tsconfig.json`
only lists project references, so `tsc --noEmit` checks no files and always passes.

## Configuration

The backend reads its settings from environment variables, then `backend/.env`, then the
defaults in [`backend/app/config.py`](backend/app/config.py). Each variable is the upper-case
name of a field in that file. [`backend/.env.example`](backend/.env.example) lists them all.

The variables you're most likely to need in development:

| Variable | Default | Description |
|----------|---------|-------------|
| `MOCK_GPU` | `false` | Simulate a GPU |
| `MOCK_MODEL_DOWNLOADS` | `false` | Fake model downloads |
| `VLLM_IMAGE_OVERRIDE` | (empty) | Use this image instead of `vllm/vllm-openai` |
| `MODELS_DIR` | `data-dev/models` | Where downloaded weights go |
| `DATA_DIR` | `data-dev` | Where the SQLite database goes |

Values saved in **Settings → System parameters** in the UI take precedence over the
environment.

## Project layout

| Path | Contents |
|------|----------|
| `backend/` | FastAPI backend, SQLite with Alembic migrations |
| `web/` | React frontend (Vite) |
| `e2e/` | Playwright end-to-end tests |
| `docker/` | Product image and the stub vLLM image |
| `data/recipes/` | Recipe catalog snapshot |
| `tools/recipe-sync/` | Tool that regenerates the snapshot; see its [README](tools/recipe-sync/README.md) |

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Contact

For business inquiries, email [hello@codetail-ai.dev](mailto:hello@codetail-ai.dev). For bugs and
feature requests, open an [issue](https://github.com/codetail-ai/vLLM-WebUI/issues). Report security
problems as described in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). The recipe catalog is derived from
[vLLM Recipes](https://github.com/vllm-project/recipes) (Apache-2.0), filtered and normalized by
`tools/recipe-sync`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
