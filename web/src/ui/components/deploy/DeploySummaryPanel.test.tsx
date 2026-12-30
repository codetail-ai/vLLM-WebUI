import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DeployPrecheckResult } from "../../../core/api/deployments";
import { DeploySummaryPanel } from "./DeploySummaryPanel";

const CHECK: DeployPrecheckResult = {
  ok: true, error_key: null, error_params: null, model_ready: false,
  gpu_indices: [0], gpu_name: "RTX 4090", port: 8100,
  image_tag: "vllm/vllm-openai:v0.26.0", vram_required_gb: 10, vram_free_gb: 21.3,
};

function renderPanel(overrides = {}, extra = {}) {
  const onOverridesChange = vi.fn();
  render(
    <DeploySummaryPanel
      recipeTitle="Qwen3.5-4B"
      modelId="Qwen/Qwen3.5-4B"
      host="huggingface.co"
      sizeLabel="8.2 GB"
      check={CHECK}
      args={["--trust-remote-code", "--max-model-len", "32768"]}
      overrides={{
        port: "8100",
        servedModelName: "Qwen/Qwen3.5-4B",
        maxModelLen: "32768",
        gpuMemoryUtilization: "0.9",
        extraArgs: "",
        startupTimeoutMinutes: "",
        imageTag: "",
        env: "",
        ...overrides,
      }}
      defaultMaxModelLen="32768"
      gpuUtilPlaceholder="0.9"
      locked={false}
      onOverridesChange={onOverridesChange}
      {...extra}
    />,
  );
  return onOverridesChange;
}

function renderPanelForRerender(overrides = {}, modelId = "Qwen/A") {
  const props = (mId: string, extraArgs: string) => ({
    recipeTitle: "R",
    modelId: mId,
    host: "huggingface.co",
    sizeLabel: "1 GB",
    check: CHECK,
    args: ["--trust-remote-code"],
    overrides: {
      port: "8100",
      servedModelName: "n",
      maxModelLen: "32768",
      gpuMemoryUtilization: "0.9",
      startupTimeoutMinutes: "",
      imageTag: "",
      env: "",
      ...overrides,
      extraArgs,
    },
    defaultMaxModelLen: "32768",
    gpuUtilPlaceholder: "0.9",
    locked: false,
    onOverridesChange: vi.fn(),
  });
  const { rerender: rr } = render(<DeploySummaryPanel {...props(modelId, (overrides as { extraArgs?: string }).extraArgs ?? "")} />);
  return { rerender: (mId: string, extraArgs: string) => rr(<DeploySummaryPanel {...props(mId, extraArgs)} />) };
}

describe("DeploySummaryPanel", () => {
  it("renders TARGET gpu line and vram check passed", () => {
    renderPanel();
    expect(screen.getByText("GPU 0 · RTX 4090")).toBeInTheDocument();
    expect(screen.getByText("VRAM check passed · 10 GB / 21.3 GB free")).toBeInTheDocument();
  });

  it("port input emits override change", async () => {
    const onChange = renderPanel();
    const port = screen.getByLabelText("PORT");
    await userEvent.clear(port);
    expect(onChange).toHaveBeenCalled();
  });

  it("shows KV cache warning only when max-model-len differs from default", () => {
    renderPanel({ maxModelLen: "65536" });
    expect(
      screen.getByText("Increasing max-model-len grows the KV cache and uses more VRAM."),
    ).toBeInTheDocument();
  });

  it("hides warning at default value and locks inputs when locked", () => {
    const onChange = vi.fn();
    render(
      <DeploySummaryPanel
        recipeTitle="Qwen3.5-4B" modelId="Qwen/Qwen3.5-4B" host="huggingface.co"
        sizeLabel={null} check={CHECK} args={[]}
        overrides={{
          port: "8100",
          servedModelName: "x",
          maxModelLen: "32768",
          gpuMemoryUtilization: "0.9",
          extraArgs: "",
          startupTimeoutMinutes: "",
          imageTag: "",
          env: "",
        }}
        defaultMaxModelLen="32768" gpuUtilPlaceholder="0.9" locked={true} onOverridesChange={onChange}
      />,
    );
    expect(
      screen.queryByText("Increasing max-model-len grows the KV cache and uses more VRAM."),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("PORT")).toBeDisabled();
  });

  it("edits the startup timeout (minutes) with a default placeholder", async () => {
    const onChange = renderPanel();
    const input = screen.getByLabelText("Startup timeout (min)");
    expect(input).toHaveAttribute("placeholder", "default");
    await userEvent.type(input, "9");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ startupTimeoutMinutes: "9" }));
  });

  it("shows existing values in the argument row editor after custom arguments are expanded", async () => {
    renderPanel({ extraArgs: "--dtype bfloat16" });
    await userEvent.click(screen.getByText("Advanced: custom args"));
    const flag = screen.getByLabelText("vLLM flag") as HTMLInputElement;
    expect(flag.value).toBe("--dtype");
  });

  it("resets the argument rows when the recipe changes (modelId changes)", async () => {
    const { rerender } = renderPanelForRerender({ extraArgs: "--dtype auto" }, "Qwen/A");
    await userEvent.click(screen.getByText("Advanced: custom args"));
    expect((screen.getByLabelText("vLLM flag") as HTMLInputElement).value).toBe("--dtype");
    rerender("Qwen/B", "");
    await userEvent.click(screen.getByText("Advanced: custom args"));
    expect(screen.queryByLabelText("vLLM flag")).toBeNull();
  });

  const IMAGES = {
    repo: "vllm/vllm-openai",
    default_tag: "v0.25.0",
    images: [
      { tag: "v0.27.0", default: false, present: false },
      { tag: "v0.25.0", default: true, present: true },
    ],
  };

  it("the image menu marks the default and the versions that need pulling, and choosing the default returns an empty string", async () => {
    const onChange = renderPanel({ imageTag: "v0.27.0" }, { engineImages: IMAGES });
    const select = screen.getByLabelText("vLLM image");
    expect(screen.getByRole("option", { name: "v0.25.0 (default)" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "v0.27.0 · will be pulled" })).toBeInTheDocument();
    await userEvent.selectOptions(select, "v0.25.0 (default)");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ imageTag: "" }));
  });

  it("still lists the current tag when it is not in the list", () => {
    renderPanel({ imageTag: "v0.24.0" }, { engineImages: IMAGES });
    expect(screen.getByRole("option", { name: "v0.24.0 (not listed)" })).toBeInTheDocument();
  });

  it("shows non-blocking warnings returned by the precheck", () => {
    renderPanel({}, {
      check: {
        ...CHECK,
        warnings: [{
          key: "deploy.warnings.vram_over_free",
          params: { gpu: 0, need_gb: 21.6, free_gb: 12, suggested: 0.45 },
        }],
      },
    });
    expect(screen.getByText(/Try 0.45 or lower/)).toBeInTheDocument();
  });

  it("shows existing values in a key-value table after environment variables are expanded", async () => {
    renderPanel({ env: "HF_HUB_OFFLINE=1" });
    await userEvent.click(screen.getByText("Advanced: environment variables"));
    expect((screen.getByLabelText("variable name") as HTMLInputElement).value).toBe("HF_HUB_OFFLINE");
  });

  it.each([
    ["docker_unavailable", {}, "Can't reach the Docker daemon"],
    ["port_conflict", { range_min: 8100, range_max: 8199 }, "No free port available"],
    ["container_name_conflict", { name: "vllm-x" }, "A container named vllm-x already exists"],
  ])("names %s as the reason instead of blaming VRAM", (key, params, headline) => {
    renderPanel({}, {
      check: { ...CHECK, ok: false, error_key: `deployments.error.${key}`, error_params: params },
    });
    expect(screen.getByText(headline)).toBeInTheDocument();
    expect(screen.queryByText(/VRAM check/)).not.toBeInTheDocument();
  });

  it("keeps the VRAM line when VRAM is the reason", () => {
    renderPanel({}, {
      check: {
        ...CHECK, ok: false, vram_free_gb: 4, error_key: "deployments.error.vram_insufficient",
        error_params: { required_gb: 10, free_gb: 4 },
      },
    });
    expect(screen.getByText("VRAM check failed · needs 10 GB · 4 GB free")).toBeInTheDocument();
  });
});
