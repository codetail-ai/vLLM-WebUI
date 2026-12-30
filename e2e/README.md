# End-to-end tests

These Playwright tests run the main flow in a real browser: first-time setup → pick a recipe → download → deploy → chat in the Playground → delete the deployment. No GPU is needed: the backend runs with `MOCK_GPU` and `MOCK_MODEL_DOWNLOADS`, and `docker/stub-vllm` stands in for vLLM.

## Prerequisites

- A Docker daemon (deployments start real stub containers)
- uv (starts the backend)
- Node.js 24
- A Linux host: the backend connects directly to the containers' bridge IPs

## Run

```bash
cd e2e
npm --prefix ../web ci           # first time only; npm test builds the frontend
npm ci
npx playwright install chromium  # first time only
npm test
```

`npm test` does the following, in order:

1. Rebuilds `web/dist`, so the tests never run against an old UI
2. Clears `.e2e-data/` and starts the backend with an empty database (`127.0.0.1:8765`)
3. Builds the `vllm-webui-stub:e2e` image
4. Runs all the tests one after another

## Debugging

- `npm run test:ui` opens interactive mode, where you can step through each action. It also rebuilds `web/dist` first.
- Running `npx playwright test` directly does not rebuild the frontend. It tests the existing `web/dist`.
- Each failed test leaves a trace in `test-results/`. Open it with `npx playwright show-trace <trace.zip>`.
- When CI fails, the report and traces are uploaded as the `e2e-report` artifact.

## Add a spec

- Put the file in `tests/*.spec.ts`. It joins the `p0` project automatically and starts with the signed-in state saved by `setup`.
- All specs share one backend and database and run one at a time (`workers: 1`). Each spec must delete the deployments it creates, or not assume that there are no deployments.
- Select elements by what the user sees (`getByRole`, `getByPlaceholder`, `getByText`). Take the strings from `web/src/ui/locales/en.json`.
- Put constants shared between specs in `lib/`. Playwright does not allow specs to import each other.
- When you wait for a state driven by SSE (downloads, deployments), set a longer `timeout` explicitly.

## Isolation from a local development instance

| Item | E2E | Local development default |
|---|---|---|
| Managed container label | `vllm-webui-e2e` | `vllm-webui` |
| Backend port | 8765 | 8000 |
| Deployment port range | 8300–8399 | 8100–8199 |
| Data directory | `e2e/.e2e-data/` (cleared on every run) | `backend/data-dev/` |

Containers with the E2E label are removed when the tests end. If a run is interrupted before that, startup reconciliation removes them as orphans the next time the backend starts, so their names do not cause conflicts.

The backend starts in `.e2e-data/`, so it does not read `backend/.env`, and your local settings do not affect the tests.

## Known limitations

- **Container name conflicts with local deployments**: a container name depends only on the model id, in lowercase with each run of other characters replaced by a hyphen. For Qwen3.5-4B it is `vllm-qwen-qwen3-5-4b`. If you have already deployed this model locally, the precheck blocks the E2E deployment. Delete the local deployment first, then run the tests again.
