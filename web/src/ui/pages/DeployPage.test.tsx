import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeploymentOut } from "../../core/api/deployments";
import i18n from "../../i18n";
import { deferred } from "../../test/deferred";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import DeployPage from "./DeployPage";

const navigateMock = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => navigateMock };
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  url: string;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  close() {}
}

const RECIPE_DETAIL = {
  id: "qwen/qwen3.5-4b",
  title: "Qwen3.5-4B",
  provider: "Qwen",
  description: "desc",
  source_url: "https://recipes.vllm.ai/Qwen/Qwen3.5-4B",
  hf_id: "Qwen/Qwen3.5-4B",
  architecture: "dense",
  parameter_count: "4B",
  active_parameters: "4B",
  context_length: 262144,
  min_vllm_version: "0.17.0",
  tasks: ["text"],
  difficulty: "beginner",
  base_args: ["--trust-remote-code"],
  base_env: {},
  features: {},
  variants: [
    {
      name: "default",
      model_id: "Qwen/Qwen3.5-4B",
      precision: "bf16",
      vram_minimum_gb: 10,
      description: "default",
      extra_args: [],
      min_vllm_version: null,
      extra_env: {},
      modelscope_id: null,
    },
  ],
  compatibility: {
    status: "compatible",
    best_variant: "default",
    reason_key: null,
    reason_params: null,
    variants: [{ name: "default", fits: true }],
  },
};

const MS_DETAIL = {
  ...RECIPE_DETAIL,
  variants: RECIPE_DETAIL.variants.map((v) => ({ ...v, modelscope_id: "Qwen/Qwen3.5-4B" })),
};

const ROUTE = "/deploy?recipe=qwen%2Fqwen3.5-4b&variant=default";

function recipeHandler() {
  return { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: RECIPE_DETAIL };
}

function noExistingDownloadHandler() {
  return {
    method: "GET",
    path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
    status: 200,
    body: null,
  };
}

const DEPLOY_PRECHECK = {
  ok: true, error_key: null, error_params: null, model_ready: false,
  gpu_indices: [0], gpu_name: "RTX 4090", port: 8100,
  image_tag: "vllm/vllm-openai:v0.26.0", vram_required_gb: 10, vram_free_gb: 24,
};

const PENDING_DEPLOYMENT: DeploymentOut = {
  id: "dep1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "Qwen/Qwen3.5-4B", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.26.0", status: "pending",
  error_key: null, error_params: null, started_at: null,
};

const COMPLETED_DOWNLOAD = {
  id: "dl1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", source: "hf",
  repo_id: "Qwen/Qwen3.5-4B", status: "completed", fail_reason: null,
  bytes_done: 6144, bytes_total: 6144,
};

function deployPrecheckHandler() {
  return { method: "POST", path: "/api/deployments/precheck", status: 200, body: DEPLOY_PRECHECK };
}

function findDeploymentHandler(rows: unknown[] = []) {
  return {
    method: "GET",
    path: "/api/deployments?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
    status: 200,
    body: rows,
  };
}

function completedDownloadHandler() {
  return {
    method: "GET",
    path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
    status: 200,
    body: COMPLETED_DOWNLOAD,
  };
}

describe("DeployPage", () => {
  afterEach(() => {
    FakeEventSource.instances = [];
    navigateMock.mockClear();
  });

  it("auto-starts a download when none exists and precheck fits, then reflects streamed progress", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const download = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
      repo_id: "Qwen/Qwen3.5-4B",
      status: "downloading",
      fail_reason: null,
      bytes_done: 0,
      bytes_total: 6144,
    };
    mockFetch([
      recipeHandler(),
      noExistingDownloadHandler(),
      {
        method: "POST",
        path: "/api/models/precheck",
        status: 200,
        body: { repo_id: "Qwen/Qwen3.5-4B", total_bytes: 6144, free_bytes: 100000, fits: true },
      },
      { method: "POST", path: "/api/models/downloads", status: 200, body: download },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("Deploy Qwen3.5-4B")).toBeInTheDocument();
    expect(await screen.findByText("Downloading")).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(1);

    act(() => {
      FakeEventSource.instances[0].onmessage?.({
        data: JSON.stringify({
          status: "completed",
          bytes_done: 6144,
          bytes_total: 6144,
          fail_reason: null,
        }),
      });
    });
    expect(await screen.findByText("Complete")).toBeInTheDocument();
  });

  it("shows the disk-insufficient card when precheck reports not enough space", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      noExistingDownloadHandler(),
      {
        method: "POST",
        path: "/api/models/precheck",
        status: 200,
        body: {
          repo_id: "Qwen/Qwen3.5-4B",
          total_bytes: 30064771072,
          free_bytes: 9663676416,
          fits: false,
        },
      },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("DISK SPACE INSUFFICIENT")).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("resumes an existing download without calling precheck or start again", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const existing = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
      repo_id: "Qwen/Qwen3.5-4B",
      status: "downloading",
      fail_reason: null,
      bytes_done: 2048,
      bytes_total: 6144,
    };
    const fetchMock = mockFetch([
      recipeHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: existing,
      },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("Downloading")).toBeInTheDocument();
    const calledPaths = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(calledPaths.some((path) => path.includes("/api/models/precheck"))).toBe(false);
    expect(calledPaths.filter((path) => path === "/api/models/downloads")).toHaveLength(0);
  });

  it("opens the gated token dialog and resumes after a token is submitted", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const gated = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
      repo_id: "Qwen/Qwen3.5-4B",
      status: "awaiting_token",
      fail_reason: null,
      bytes_done: 0,
      bytes_total: 0,
    };
    mockFetch([
      recipeHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: gated,
      },
      {
        method: "PATCH",
        path: "/api/models/downloads/dl1/token",
        status: 200,
        body: { ...gated, status: "pending" },
      },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(
      await screen.findByRole("dialog", { name: "HuggingFace access token" }),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("HF token"), "hf_secret");
    await userEvent.click(screen.getByRole("button", { name: "Save token" }));
    expect(await screen.findByText("Queued")).toBeInTheDocument();
  });

  it("starts the download directly when a fresh gated model's precheck fails with models.gated, opening the gated dialog", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const awaitingToken = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
      repo_id: "Qwen/Qwen3.5-4B",
      status: "awaiting_token",
      fail_reason: null,
      bytes_done: 0,
      bytes_total: 0,
    };
    mockFetch([
      recipeHandler(),
      noExistingDownloadHandler(),
      {
        method: "POST",
        path: "/api/models/precheck",
        status: 401,
        body: { detail: "models.gated" },
      },
      { method: "POST", path: "/api/models/downloads", status: 200, body: awaitingToken },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(
      await screen.findByRole("dialog", { name: "HuggingFace access token" }),
    ).toBeInTheDocument();
  });

  it("shows a resume button for a failed download and retries it", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const failed = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
      repo_id: "Qwen/Qwen3.5-4B",
      status: "failed",
      fail_reason: "network_interrupted",
      bytes_done: 1024,
      bytes_total: 6144,
    };
    mockFetch([
      recipeHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: failed,
      },
      {
        method: "POST",
        path: "/api/models/downloads/dl1/retry",
        status: 200,
        body: { ...failed, status: "pending", fail_reason: null },
      },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("Failed")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByText("Queued")).toBeInTheDocument();
  });

  it("offers a HuggingFace/ModelScope source picker when both are available, and starts the chosen source", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const download = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "modelscope",
      repo_id: "Qwen/Qwen3.5-4B",
      status: "downloading",
      fail_reason: null,
      bytes_done: 0,
      bytes_total: 6144,
    };
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes/qwen/qwen3.5-4b",
        status: 200,
        body: MS_DETAIL,
      },
      noExistingDownloadHandler(),
      {
        method: "POST",
        path: "/api/models/precheck",
        status: 200,
        body: { repo_id: "Qwen/Qwen3.5-4B", total_bytes: 6144, free_bytes: 100000, fits: true },
      },
      { method: "POST", path: "/api/models/downloads", status: 200, body: download },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByRole("button", { name: "ModelScope" })).toBeInTheDocument();
    expect(FakeEventSource.instances).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "ModelScope" }));
    await userEvent.click(screen.getByRole("button", { name: "Start download" }));

    expect(await screen.findByText("Downloading")).toBeInTheDocument();
    expect(FakeEventSource.instances[0].url).toBe("/api/models/downloads/dl1/stream");
  });

  it("shows Start deployment after download completes and creates a deployment", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      { method: "POST", path: "/api/deployments", status: 200, body: PENDING_DEPLOYMENT },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("GPU 0 · RTX 4090")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Start deployment" }));

    const createCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === "/api/deployments" && call[1]?.method === "POST",
    );
    expect(createCall).toBeDefined();
    expect(JSON.parse(String(createCall![1]!.body))).toEqual({
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      port: 8100,
      served_model_name: "Qwen3.5-4B",
      params: {},
    });
  });

  it("sends gpu_memory_utilization in params only when changed from the recipe default", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      { method: "POST", path: "/api/deployments", status: 200, body: PENDING_DEPLOYMENT },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("GPU 0 · RTX 4090")).toBeInTheDocument();
    const gpuInput = await screen.findByLabelText("--gpu-memory-utilization");
    await userEvent.clear(gpuInput);
    await userEvent.type(gpuInput, "0.7");
    await userEvent.click(screen.getByRole("button", { name: "Start deployment" }));

    const createCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === "/api/deployments" && call[1]?.method === "POST",
    );
    expect(createCall).toBeDefined();
    const body = JSON.parse(String(createCall![1]!.body));
    expect(body.params).toEqual({ gpu_memory_utilization: 0.7 });
  });

  it("lets the right column shrink so long log lines wrap instead of widening the page", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([{ ...PENDING_DEPLOYMENT, status: "checking_health" }]),
      completedDownloadHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await screen.findByText("CONTAINER LOG");
    const rightColumn = screen.getByRole("main").lastElementChild as HTMLElement;
    expect(rightColumn).toContainElement(screen.getByText("CONTAINER LOG"));
    expect(rightColumn.style.minWidth).toBe("0px");
  });

  it("drives stepper steps 2-4 and log panel from deployment SSE events", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([{ ...PENDING_DEPLOYMENT, status: "checking_health" }]),
      completedDownloadHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("CONTAINER LOG")).toBeInTheDocument();
    expect(screen.getByText("vllm-openai:v0.26.0")).toBeInTheDocument();
    expect(screen.getByText("done")).toBeInTheDocument();
    expect(screen.getByText("in progress")).toBeInTheDocument();

    const deployStream = FakeEventSource.instances.find(
      (s) => s.url === "/api/deployments/events",
    );
    act(() => {
      deployStream!.onmessage?.({
        data: JSON.stringify({
          deployment_id: "dep1",
          status: "checking_health", error_key: null, error_params: null,
          log: { ts: 1752300718, line: "Loading weights" },
        }),
      });
    });
    expect(await screen.findByText("Loading weights")).toBeInTheDocument();
  });

  it("shows the success card with next-step actions when the deployment is running", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([{ ...PENDING_DEPLOYMENT, status: "running" }]),
      completedDownloadHandler(),
      {
        method: "GET",
        path: "/api/deployments/dep1",
        status: 200,
        body: { ...PENDING_DEPLOYMENT, status: "running", api_key: "sk-test-key" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(
      await screen.findByText("Qwen/Qwen3.5-4B is live on port 8100"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try in Playground" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manage deployments" })).toBeInTheDocument();
    expect(await screen.findByText("API ACCESS")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel deployment" }),
    ).not.toBeInTheDocument();
  });

  it("shows ErrorBanner on failed deployment and retries with a new port", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const failed = {
      ...PENDING_DEPLOYMENT,
      status: "failed",
      error_key: "deployments.error.port_conflict",
      error_params: { port: 8100 },
    };
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([failed]),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/deployments/dep1/retry",
        status: 200,
        body: { ...PENDING_DEPLOYMENT, port: 8102 },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("Port 8100 is already in use")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText("8101"), "8102");
    await userEvent.click(screen.getByRole("button", { name: "Retry with a different port" }));

    const retryCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/retry"));
    expect(retryCall).toBeDefined();
    expect(JSON.parse(String(retryCall![1]!.body))).toEqual({
      port: 8102,
      served_model_name: "Qwen/Qwen3.5-4B",
      params: {},
      extra_args: "",
    });
  });

  it("unlocks overrides on a failed deployment and retries with the adjusted params", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const failed = {
      ...PENDING_DEPLOYMENT,
      status: "failed",
      error_key: "deployments.error.vram_insufficient",
      error_params: {},
      engine_overrides: {
        params: { max_model_len: 100000 },
        extra_args: ["--enforce-eager", "--default-chat-template-kwargs", '{"enable_thinking": true}'],
      },
    };
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([failed]),
      completedDownloadHandler(),
      { method: "POST", path: "/api/deployments/dep1/retry", status: 200, body: PENDING_DEPLOYMENT },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(
      await screen.findByText("Not enough free VRAM to deploy this model"),
    ).toBeInTheDocument();
    const maxLenInput = await screen.findByDisplayValue("100000");
    expect(maxLenInput).toBeEnabled();
    const gpuInput = screen.getByLabelText("--gpu-memory-utilization");
    await userEvent.type(gpuInput, "0.7");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    const retryCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/retry"));
    expect(retryCall).toBeDefined();
    expect(JSON.parse(String(retryCall![1]!.body))).toEqual({
      port: 8100,
      served_model_name: "Qwen/Qwen3.5-4B",
      params: { max_model_len: 100000, gpu_memory_utilization: 0.7 },
      extra_args: `--enforce-eager --default-chat-template-kwargs '{"enable_thinking": true}'`,
    });
  });

  it("offers a Retry action for a stopped deployment restored on mount and retries it", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const stopped = { ...PENDING_DEPLOYMENT, status: "stopped" };
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([stopped]),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/deployments/dep1/retry",
        status: 200,
        body: PENDING_DEPLOYMENT,
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    const retryButton = await screen.findByRole("button", { name: "Retry" });
    expect(await screen.findByDisplayValue("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    await userEvent.click(retryButton);

    const retryCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/retry"));
    expect(retryCall).toBeDefined();
    expect(JSON.parse(String(retryCall![1]!.body))).toEqual({
      port: 8100,
      served_model_name: "Qwen/Qwen3.5-4B",
      params: {},
      extra_args: "",
    });
  });

  it("shows a re-download button on a completed download and re-downloads after confirming", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/models/downloads/dl1/redownload",
        status: 200,
        body: { ...COMPLETED_DOWNLOAD, status: "pending", bytes_done: 0 },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Re-download" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete & re-download" }),
    );
    expect(await screen.findByText("Queued")).toBeInTheDocument();
  });

  it("deletes a completed download only after typing the model id, then offers to download again", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      { method: "DELETE", path: "/api/models/downloads/dl1", status: 200, body: null },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Delete weights" }));
    expect(screen.getByText(/removes 0\.0 GB of model files/)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Delete permanently" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Model ID"), "Qwen/Qwen3.5-4B");
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/models/downloads/dl1",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Delete weights" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Downloaded weights deleted.");
    expect(screen.getByRole("button", { name: "Start download" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "ModelScope" })).not.toBeInTheDocument();
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();
  });

  it("closes the confirm dialog and shows an error message when redownload fails", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/models/downloads/dl1/redownload",
        status: 502,
        body: { detail: "models.redownload_failed" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Re-download" }));
    const confirmButton = await screen.findByRole("button", { name: "Delete & re-download" });
    await userEvent.click(confirmButton);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Delete & re-download" })).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
  });

  it("shows an error message when resuming a failed download fails", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const failed = {
      ...COMPLETED_DOWNLOAD,
      status: "failed",
      fail_reason: "network_interrupted",
      bytes_done: 1024,
    };
    mockFetch([
      recipeHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: failed,
      },
      { method: "POST", path: "/api/models/downloads/dl1/retry", status: 502, body: { detail: "models.retry_failed" } },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Resume" }));

    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
  });

  it("shows an error message when canceling an active deployment fails", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([PENDING_DEPLOYMENT]),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/deployments/dep1/cancel",
        status: 502,
        body: { detail: "deployments.cancel_failed" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Cancel deployment" }));

    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
  });

  it("shows an error message and does not navigate when canceling an active download fails", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const downloading = {
      ...COMPLETED_DOWNLOAD,
      status: "downloading",
      bytes_done: 2048,
      bytes_total: 6144,
    };
    mockFetch([
      recipeHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: downloading,
      },
      deployPrecheckHandler(),
      findDeploymentHandler(),
      {
        method: "POST",
        path: "/api/models/downloads/dl1/cancel",
        status: 502,
        body: { detail: "models.invalid_state" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Cancel deployment" }));

    expect(
      await screen.findByText("This action isn't available for the current download state."),
    ).toBeInTheDocument();
    expect(screen.getByText("Downloading")).toBeInTheDocument();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("clears the other side's error when a new action is taken on the opposite side", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/deployments",
        status: 502,
        body: { detail: "deployments.start_failed" },
      },
      {
        method: "POST",
        path: "/api/models/downloads/dl1/redownload",
        status: 502,
        body: { detail: "models.repo_not_found" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Start deployment" }));
    expect(
      await screen.findByText(
        "Couldn't start the container. Check that Docker is running, then try again.",
      ),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Re-download" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete & re-download" }),
    );

    expect(
      await screen.findByText("Couldn't find this model on the selected source."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "Couldn't start the container. Check that Docker is running, then try again.",
      ),
    ).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some((call) => String(call[0]) === "/api/deployments")).toBe(
      true,
    );
  });

  it("tells the user to re-download when a completed download's files are incomplete on disk", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: { ...COMPLETED_DOWNLOAD, disk_state: "incomplete" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(
      await screen.findByText(
        "The model files on disk are missing or incomplete. Re-download the model before deploying.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Model ready.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-download" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start deployment" })).toBeDisabled();
  });

  it("hides the re-download button for a local-source download", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: { ...COMPLETED_DOWNLOAD, source: "local" },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByRole("button", { name: "Start deployment" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Re-download" })).not.toBeInTheDocument();
  });

  function countCalls(fetchMock: ReturnType<typeof mockFetch>, method: string, path: string) {
    return fetchMock.mock.calls.filter(
      ([url, init]) => String(url).endsWith(path) && (init?.method ?? "GET") === method,
    ).length;
  }

  it("the button is aria-disabled while the deploy request is in progress, and repeated clicks do not create a second deployment", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const gate = deferred();
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      {
        method: "POST",
        path: "/api/deployments",
        status: 200,
        body: PENDING_DEPLOYMENT,
        wait: gate.promise,
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    const button = await screen.findByRole("button", { name: "Start deployment" });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");

    await userEvent.click(button);
    expect(countCalls(fetchMock, "POST", "/api/deployments")).toBe(1);

    gate.resolve();
  });

  it("the button is aria-disabled while the download request is in progress, and repeated clicks do not create a second download", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const gate = deferred();
    const fetchMock = mockFetch([
      {
        method: "GET",
        path: "/api/recipes/qwen/qwen3.5-4b",
        status: 200,
        body: MS_DETAIL,
      },
      noExistingDownloadHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      {
        method: "POST",
        path: "/api/models/precheck",
        status: 200,
        body: { repo_id: "Qwen/Qwen3.5-4B", total_bytes: 6144, free_bytes: 100000, fits: true },
        wait: gate.promise,
      },
      { method: "POST", path: "/api/models/downloads", status: 200, body: COMPLETED_DOWNLOAD },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    const button = await screen.findByRole("button", { name: "Start download" });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");

    await userEvent.click(button);
    expect(countCalls(fetchMock, "POST", "/api/models/precheck")).toBe(1);

    gate.resolve();
  });

  it("edit mode: running deployment's fields unlock and apply lists the diff before rebuilding", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const running = { ...PENDING_DEPLOYMENT, status: "running" };
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([running]),
      completedDownloadHandler(),
      { method: "GET", path: "/api/deployments/dep1", status: 200,
        body: { ...running, api_key: "sk-test-key" } },
      { method: "PUT", path: "/api/deployments/dep1/config", status: 200, body: PENDING_DEPLOYMENT },
    ]);

    renderWithProviders(<DeployPage />, { route: `${ROUTE}&edit=1` });

    expect(await screen.findByDisplayValue("Qwen/Qwen3.5-4B")).toBeEnabled();
    const apply = screen.getByRole("button", { name: "Apply changes" });
    expect(apply).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Startup timeout (min)"), "90");
    await userEvent.click(apply);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Startup timeout (min)");
    expect(dialog).toHaveTextContent("(default)");
    expect(dialog).toHaveTextContent("90");
    expect(dialog).toHaveTextContent(/stops the container and rebuilds it/);
    await userEvent.click(screen.getByRole("button", { name: "Apply & restart" }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/dep1/config"));
      expect(call).toBeDefined();
      expect(JSON.parse(String(call![1]!.body))).toEqual({
        port: 8100,
        served_model_name: "Qwen/Qwen3.5-4B",
        params: {},
        extra_args: "",
        startup_timeout_minutes: 90,
      });
    });
  });

  it("without edit mode a running deployment's fields stay locked", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const running = { ...PENDING_DEPLOYMENT, status: "running" };
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([running]),
      completedDownloadHandler(),
      { method: "GET", path: "/api/deployments/dep1", status: 200,
        body: { ...running, api_key: "sk-test-key" } },
    ]);
    renderWithProviders(<DeployPage />, { route: ROUTE });
    expect(await screen.findByDisplayValue("Qwen/Qwen3.5-4B")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull();
  });

  it("health timeout banner retries with a longer timeout and shows the failure log", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const failed = {
      ...PENDING_DEPLOYMENT,
      status: "failed",
      error_key: "deployments.error.health_timeout",
      error_params: { timeout_seconds: 1800, timeout_minutes: 30, stalled: false },
    };
    const fetchMock = mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler([failed]),
      completedDownloadHandler(),
      { method: "GET", path: "/api/deployments/dep1", status: 200,
        body: { ...failed, api_key: "sk", failure_log: "Loading weights 80%" } },
      { method: "POST", path: "/api/deployments/dep1/retry", status: 200, body: PENDING_DEPLOYMENT },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByText("Loading weights 80%")).toBeInTheDocument();
    expect(await screen.findByDisplayValue("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Increase timeout & retry" }));

    const retryCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith("/retry"));
    expect(retryCall).toBeDefined();
    expect(JSON.parse(String(retryCall![1]!.body))).toEqual({
      port: 8100,
      served_model_name: "Qwen/Qwen3.5-4B",
      params: {},
      extra_args: "",
      startup_timeout_minutes: 60,
    });
  });

  it("offers only ModelScope for a custom model registered there", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([
      {
        method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200,
        body: { ...MS_DETAIL, custom: true },
      },
      noExistingDownloadHandler(),
      {
        method: "POST", path: "/api/models/precheck", status: 200,
        body: { repo_id: "Qwen/Qwen3.5-4B", total_bytes: 6144, free_bytes: 100000, fits: true },
      },
      {
        method: "POST", path: "/api/models/downloads", status: 200,
        body: { ...COMPLETED_DOWNLOAD, source: "modelscope", status: "downloading" },
      },
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(await screen.findByRole("button", { name: "ModelScope" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "HuggingFace" })).not.toBeInTheDocument();
    expect(screen.getByText(/modelscope\.cn/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start download" }));
    expect(await screen.findByText("Downloading")).toBeInTheDocument();
    const start = fetchMock.mock.calls.find(([url]) => String(url) === "/api/models/downloads");
    expect(JSON.parse(String(start?.[1]?.body)).source).toBe("modelscope");
  });

  it("shows why the download could not start and starts it from the retry button", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const start = {
      method: "POST", path: "/api/models/downloads", status: 502,
      body: { detail: "models.repo_not_found" } as unknown,
    };
    mockFetch([
      recipeHandler(),
      noExistingDownloadHandler(),
      {
        method: "POST", path: "/api/models/precheck", status: 200,
        body: { repo_id: "Qwen/Qwen3.5-4B", total_bytes: 6144, free_bytes: 100000, fits: true },
      },
      start,
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    expect(
      await screen.findByText("Couldn't find this model on the selected source."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Queued")).not.toBeInTheDocument();

    start.status = 200;
    start.body = { ...COMPLETED_DOWNLOAD, status: "downloading" };
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Downloading")).toBeInTheDocument();
  });

  it("hides the source picker until a failed lookup of the existing download is retried", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const lookup = { ...noExistingDownloadHandler(), status: 500, body: { detail: "unknown" } as unknown };
    mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: MS_DETAIL },
      lookup,
      deployPrecheckHandler(),
      findDeploymentHandler(),
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByRole("button", { name: "Start download" })).not.toBeInTheDocument();
    lookup.status = 200;
    lookup.body = null;
    await userEvent.click(retry);
    expect(await screen.findByRole("button", { name: "Start download" })).toBeInTheDocument();
  });

  it("names the deployments that block a re-download", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      completedDownloadHandler(),
      {
        method: "POST", path: "/api/models/downloads/dl1/redownload", status: 409,
        body: {
          detail: "models.in_use",
          deployments: [{ id: "dep1", served_model_name: "qwen-4b", status: "running" }],
        },
      },
    ]);

    renderWithProviders(<DeployPage />, { route: ROUTE });

    await userEvent.click(await screen.findByRole("button", { name: "Re-download" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete & re-download" }));
    expect(
      await screen.findByText("Still used by: qwen-4b. Stop those deployments first."),
    ).toBeInTheDocument();
  });

  it("translates the local disk source", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(),
      deployPrecheckHandler(),
      findDeploymentHandler(),
      { ...completedDownloadHandler(), body: { ...COMPLETED_DOWNLOAD, source: "local" } },
    ]);
    await i18n.changeLanguage("zh-TW");
    try {
      renderWithProviders(<DeployPage />, { route: ROUTE });
      expect(await screen.findByText(/本機磁碟/)).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("en");
    }
  });

  it("shows a field message and disables Start deployment while the port is invalid", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      recipeHandler(), completedDownloadHandler(), deployPrecheckHandler(), findDeploymentHandler(),
    ]);
    renderWithProviders(<DeployPage />, { route: ROUTE });
    const start = await screen.findByRole("button", { name: "Start deployment" });
    await waitFor(() => expect(start).toBeEnabled());
    await userEvent.type(screen.getByLabelText("PORT"), "x");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole number.");
    expect(start).toBeDisabled();
  });

  it("offers a retry rather than not found when the recipe cannot be loaded", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      { ...recipeHandler(), status: 500, body: { detail: "boom" } },
      noExistingDownloadHandler(), findDeploymentHandler(),
    ]);
    renderWithProviders(<DeployPage />, { route: ROUTE });
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't find this recipe or variant.")).not.toBeInTheDocument();
  });
});
