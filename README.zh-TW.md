# vLLM-WebUI

**Self-hosted 的 [vLLM](https://github.com/vllm-project/vllm) 部署與執行介面。**

[![CI](https://github.com/codetail-ai/vLLM-WebUI/actions/workflows/ci.yml/badge.svg)](https://github.com/codetail-ai/vLLM-WebUI/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.12-blue.svg)](backend/pyproject.toml)
[![Node](https://img.shields.io/badge/node-24-green.svg)](web/package.json)

[English](README.md) | 繁體中文

vLLM-WebUI 把一台 GPU 主機變成自助式的 LLM serving 平台：從 vLLM 官方 Recipe 目錄挑模型、下載權重，
在瀏覽器裡開出 OpenAI-compatible endpoint。所有東西都跑在你自己的硬體上。

![儀表板：GPU 使用狀況與執行中的 Qwen3.8-27B 部署](.github/images/dashboard.zh-TW.png)

> **狀態：** v0.1.0。1.0 之前，API 與資料庫 schema 可能在 minor 版本間變動。

## 功能

- **Recipe 目錄**——官方 [vLLM Recipes](https://github.com/vllm-project/recipes)，依 GPU 的 VRAM
  判斷相容性。任一 HuggingFace／ModelScope repo 或本機目錄都能登錄為自訂條目。
- **模型下載**——支援 HuggingFace 與 ModelScope，即時進度、排隊下載、SHA-256 驗證。
- **一鍵部署**——以官方 vLLM Docker 映像啟動，GPU、埠號與 API key 都由後端處理。
- **生命週期管理**——停止、啟動、改參數、回滾、重新產生 API key。
- **Playground**——對任一執行中的部署串流對談。
- **監控**——儀表板即時顯示 GPU 與各部署的指標（TPS、TTFT、KV cache）。
- **效能測試**——以 [GuideLLM](https://github.com/vllm-project/guidellm) 壓測。
- **白話錯誤訊息**——常見失敗都附上原因與下一步。

## 快速開始

需要一台 Linux 主機（或 Windows + WSL2），具備 NVIDIA GPU、Docker Engine、
Docker Compose 2.30 以上，以及 [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)。

```bash
git clone https://github.com/codetail-ai/vLLM-WebUI.git
cd vLLM-WebUI
./scripts/check-host.sh
docker compose up -d
```

`check-host.sh` 會檢查 Docker、Compose v2、NVIDIA 驅動、NVIDIA Container Toolkit，以及 8000 埠是否空著。
它只回報問題、不會動手修正；唯一留下的是第一次執行時拉取的小映像 `ubuntu:24.04`，用來測試容器能否使用 GPU。

開啟 <http://localhost:8000>，並立刻建立管理員帳號。建立之前，任何連得到 8000 埠的人都能搶先建立，
進而控制這台主機。

> [!WARNING]
> 後端掛載了 Docker socket，能登入 WebUI 的人就能以 root 身分在主機上執行容器。請只在受信任的網路中執行，
> 詳見 [SECURITY.md](SECURITY.md)。

WebUI 在所有網路介面的 8000 埠上監聽，部署出來的服務使用 8100–8199 埠，請用防火牆限制可連線的來源。

### 問題排除

`check-host.sh` 的每一行 `[FAIL]` 都會說明要修什麼。最常見的幾種：

- **Docker daemon：permission denied**：把你的使用者加入 `docker` 群組，登出再登入。
- **NVIDIA Container Toolkit**：驅動正常，但容器看不到 GPU。安裝 Toolkit 並執行
  `sudo nvidia-ctk runtime configure --runtime=docker`，再重新啟動 Docker。
- **WSL2**：NVIDIA 驅動要裝在 Windows 上，不是裝在 WSL 裡；並在 Docker Desktop 啟用 WSL integration。

## 本機開發

開發不需要 GPU：mock 模式會模擬 GPU 與下載，部署則以 stub 映像代替 vLLM。

### 前置需求

- Python 3.12 與 [uv](https://docs.astral.sh/uv/)
- Node.js 24
- Docker（只有跑部署或 E2E 測試時需要）

### 啟動後端

```bash
cd backend
cp .env.example .env               # 接著設定 MOCK_GPU=true 與 MOCK_MODEL_DOWNLOADS=true
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
```

後端的 SQLite 資料庫在 `backend/data-dev/app.db`。要從頭來過，先停掉後端、刪除 `backend/data-dev/`，
再跑一次 migration。

### 啟動前端

在另一個終端機：

```bash
cd web
npm install
npm run dev
```

開啟 <http://localhost:5173>。Vite 會把 `/api` 轉給 8000 埠的後端。

### 沒有 GPU 也能部署

要跑完整的部署流程，先建置 stub vLLM 映像：

```bash
docker build -t vllm-webui-stub:test docker/stub-vllm
```

然後在 `backend/.env` 加上 `VLLM_IMAGE_OVERRIDE=vllm-webui-stub:test`，重新啟動後端。

## 除錯

- **VS Code**——`.vscode/launch.json` 提供 `Backend: FastAPI (uvicorn)`、`Frontend: Vite dev server`、
  `Frontend: Chrome` 與組合的 `Fullstack: …` 設定。開啟 **Run and Debug** 選一個，即可在
  `backend/app` 或 `web/src` 下中斷點。
- **後端日誌**——在 `uvicorn` 指令加上 `--log-level debug`。
- **API**——在 <http://localhost:8000/docs> 瀏覽與呼叫 API。請先從 UI 登入；除了 `/api/health`、
  `/api/auth/status`、`/api/auth/setup` 與 `/api/auth/login`，其餘端點都需要登入 session。
- **部署容器**——後端管理的容器都帶有 `managed-by=vllm-webui` label，名稱為 `vllm-MODEL_NAME`：

  ```bash
  docker ps --filter label=managed-by=vllm-webui
  docker logs -f CONTAINER_NAME
  ```

- **Docker Compose**——`docker compose logs -f webui` 顯示後端日誌。
- **E2E 測試**——Playwright 會為每個失敗的測試留下 trace，詳見 [e2e/README.md](e2e/README.md#debugging)。

## 測試

CI 會跑以下檢查，送 PR 前請先跑過：

```bash
(cd backend && uv run ruff check . && uv run ruff check --config pyproject.toml ../scripts && uv run pytest)
(cd web && npm run lint && npm test && npm run build)
(cd tools/recipe-sync && uv run ruff check . && uv run pytest)
(cd docker/stub-vllm && uv run pytest)
python3 -m unittest discover -s scripts -p 'test_*.py'
python3 scripts/check_no_comments.py
docker build -f docker/Dockerfile . && docker build docker/stub-vllm
(cd e2e && npm ci && npx playwright install chromium && npm test)    # 需要 Linux 主機上的 Docker
```

前端型別請以 `npm run build` 檢查，不要用 `tsc --noEmit`：`web/tsconfig.json` 只列出 project references，`tsc --noEmit` 不會檢查任何檔案，永遠通過。

## 設定

後端設定的優先順序是環境變數 → `backend/.env` → [`backend/app/config.py`](backend/app/config.py)
的預設值。變數名稱是該檔欄位名的大寫，完整清單見 [`backend/.env.example`](backend/.env.example)。

開發時最常用的變數：

| 變數 | 預設值 | 說明 |
|------|--------|------|
| `MOCK_GPU` | `false` | 模擬 GPU |
| `MOCK_MODEL_DOWNLOADS` | `false` | 模擬模型下載 |
| `VLLM_IMAGE_OVERRIDE` | （空） | 以此映像取代 `vllm/vllm-openai` |
| `MODELS_DIR` | `data-dev/models` | 權重下載位置 |
| `DATA_DIR` | `data-dev` | SQLite 資料庫位置 |

在 UI 的 **設定 → 系統參數** 存下的值優先於環境變數。

## 專案結構

| 路徑 | 內容 |
|------|------|
| `backend/` | FastAPI 後端，SQLite 搭配 Alembic migration |
| `web/` | React 前端（Vite） |
| `e2e/` | Playwright E2E 測試 |
| `docker/` | 產品映像與 stub vLLM 映像 |
| `data/recipes/` | Recipe 目錄快照 |
| `tools/recipe-sync/` | 重新產生快照的工具，見其 [README](tools/recipe-sync/README.md) |

## 參與貢獻

歡迎提出 issue 與 pull request，請見 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 聯絡方式

商務合作請來信 [hello@codetail-ai.dev](mailto:hello@codetail-ai.dev)。問題回報與功能建議請開
[issue](https://github.com/codetail-ai/vLLM-WebUI/issues)；安全問題請依 [SECURITY.md](SECURITY.md) 私下回報。

## 授權

[Apache License 2.0](LICENSE)。Recipe 目錄取自
[vLLM Recipes](https://github.com/vllm-project/recipes)（Apache-2.0），由 `tools/recipe-sync` 篩選並正規化。
詳見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
