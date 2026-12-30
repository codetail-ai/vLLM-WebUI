import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeploymentOut } from "../api/deployments";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { useDeploymentRow } from "./useDeploymentRow";

function deployment(overrides: Partial<DeploymentOut> = {}): DeploymentOut {
  return {
    id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
    served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
    image_tag: "vllm/vllm-openai:v0.25.0", status: "stopped",
    error_key: null, error_params: null, started_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeploymentRow", () => {
  it("takes the initial status from the deployment snapshot", () => {
    mockFetch([]);
    const { result } = renderHook(() => useDeploymentRow(deployment(), () => {}));

    expect(result.current.status).toBe("stopped");
    expect(result.current.busy).toBe(false);
    expect(result.current.actionErrorKey).toBeNull();
    expect(result.current.showLogs).toBe(false);
    expect(result.current.confirmingDelete).toBe(false);
  });

  it("tells the caller to refetch after an action succeeds and clears busy", async () => {
    mockFetch([
      { method: "POST", path: "/api/deployments/d1/start", status: 200,
        body: deployment({ status: "pending" }) },
    ]);
    const onChanged = vi.fn();
    const { result } = renderHook(() => useDeploymentRow(deployment(), onChanged));

    await act(async () => {
      await result.current.actions.start();
    });

    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(false);
    expect(result.current.actionErrorKey).toBeNull();
  });

  it("on a failed action stores the error key rather than translated text and does not trigger a refetch", async () => {
    mockFetch([
      { method: "POST", path: "/api/deployments/d1/start", status: 500,
        body: { detail: "deployments.start_failed" } },
    ]);
    const onChanged = vi.fn();
    const { result } = renderHook(() => useDeploymentRow(deployment(), onChanged));

    await act(async () => {
      await result.current.actions.start();
    });

    expect(result.current.actionErrorKey).toBe("deployments.start_failed");
    expect(onChanged).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
  });

  it("closes the confirmation dialog even when deletion fails so it does not hide the error", async () => {
    mockFetch([
      { method: "DELETE", path: "/api/deployments/d1", status: 502,
        body: { detail: "deployments.delete_failed" } },
    ]);
    const { result } = renderHook(() => useDeploymentRow(deployment(), () => {}));

    act(() => {
      result.current.actions.openDelete();
    });
    expect(result.current.confirmingDelete).toBe(true);

    await act(async () => {
      await result.current.actions.confirmDelete();
    });

    expect(result.current.confirmingDelete).toBe(false);
    expect(result.current.actionErrorKey).toBe("deployments.delete_failed");
  });

  it("deleting a running deployment requires typing its name, and a failure keeps the dialog open with an inline error", async () => {
    mockFetch([
      { method: "DELETE", path: "/api/deployments/d1", status: 502,
        body: { detail: "deployments.delete_failed" } },
    ]);
    const { result } = renderHook(() =>
      useDeploymentRow(deployment({ status: "running" }), () => {}),
    );
    expect(result.current.deleteRequiresName).toBe(true);

    act(() => {
      result.current.actions.openDelete();
    });
    await act(async () => {
      await result.current.actions.confirmDelete();
    });

    expect(result.current.confirmingDelete).toBe(true);
    expect(result.current.actionErrorKey).toBe("deployments.delete_failed");
  });

  it("deleting a deployment at rest uses the plain confirmation dialog", () => {
    mockFetch([]);
    const { result } = renderHook(() => useDeploymentRow(deployment(), () => {}));
    expect(result.current.deleteRequiresName).toBe(false);
  });

  it("tells the caller to refetch when SSE reaches a terminal state, only once per state", async () => {
    mockFetch([]);
    const onChanged = vi.fn();
    const { result } = renderHook(() =>
      useDeploymentRow(deployment({ status: "pending" }), onChanged),
    );

    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "d1", status: "running", error_key: null, error_params: null,
      });
    });

    await waitFor(() => expect(result.current.status).toBe("running"));
    expect(onChanged).toHaveBeenCalledTimes(1);

    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "d1", status: "running", error_key: null, error_params: null,
      });
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("triggers another refetch when a running deployment is rebuilt and returns to running", async () => {
    mockFetch([]);
    const onChanged = vi.fn();
    const { result } = renderHook(() =>
      useDeploymentRow(deployment({ status: "running" }), onChanged),
    );

    for (const status of ["pending", "running"] as const) {
      act(() => {
        FakeEventSource.instances[0].emit({
          deployment_id: "d1", status, error_key: null, error_params: null,
        });
      });
      await waitFor(() => expect(result.current.status).toBe(status));
    }

    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("triggers another refetch when a failed deployment is retried and fails again", async () => {
    mockFetch([]);
    const onChanged = vi.fn();
    const { result, rerender } = renderHook(
      ({ status }: { status: DeploymentOut["status"] }) =>
        useDeploymentRow(deployment({ status }), onChanged),
      { initialProps: { status: "failed" } },
    );

    rerender({ status: "pending" });
    expect(result.current.status).toBe("pending");
    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "d1", status: "failed", error_key: null, error_params: null,
      });
    });

    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("a null error_key in a live event overrides the old snapshot error without per-field fallback", async () => {
    mockFetch([]);
    const { result } = renderHook(() =>
      useDeploymentRow(
        deployment({
          status: "running",
          error_key: "deployments.error.runtime_oom",
          error_params: { exit_code: 137 },
        }),
        () => {},
      ),
    );
    expect(result.current.errorKey).toBe("deployments.error.runtime_oom");

    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "d1", status: "stopped", error_key: null, error_params: null,
      });
    });

    await waitFor(() => expect(result.current.status).toBe("stopped"));
    expect(result.current.errorKey).toBeNull();
    expect(result.current.errorParams).toBeNull();
  });

  it("a deleted event triggers a refetch but is not exposed as a display status", async () => {
    mockFetch([]);
    const onChanged = vi.fn();
    const { result } = renderHook(() =>
      useDeploymentRow(deployment({ status: "running" }), onChanged),
    );

    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "d1", status: "deleted", error_key: null, error_params: null,
      });
    });

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(result.current.status).toBe("running");
  });

  it("toggleLogs toggles showLogs", () => {
    mockFetch([]);
    const { result } = renderHook(() => useDeploymentRow(deployment(), () => {}));

    act(() => {
      result.current.actions.toggleLogs();
    });
    expect(result.current.showLogs).toBe(true);

    act(() => {
      result.current.actions.toggleLogs();
    });
    expect(result.current.showLogs).toBe(false);
  });

  it("rollback goes through retry with restore_last_good", async () => {
    const fetchMock = mockFetch([
      { method: "POST", path: "/api/deployments/d1/retry", status: 200,
        body: deployment({ status: "pending" }) },
    ]);
    const onChanged = vi.fn();
    const { result } = renderHook(() =>
      useDeploymentRow(deployment({ status: "failed" }), onChanged),
    );

    await act(async () => {
      await result.current.actions.rollback();
    });

    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({ restore_last_good: true });
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("calls onDeleted only after deletion succeeds", async () => {
    mockFetch([
      { method: "DELETE", path: "/api/deployments/d1", status: 200, body: null },
    ]);
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useDeploymentRow(deployment(), () => {}, onDeleted));

    await act(async () => {
      await result.current.actions.confirmDelete();
    });
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("shows the new error when the snapshot fails again with the same status", () => {
    mockFetch([]);
    const { result, rerender } = renderHook(
      ({ row }: { row: DeploymentOut }) => useDeploymentRow(row, () => {}),
      {
        initialProps: {
          row: deployment({
            status: "failed", error_key: "deployments.error.port_conflict", error_params: { port: 8100 },
          }),
        },
      },
    );
    rerender({
      row: deployment({
        status: "failed", error_key: "deployments.error.port_conflict", error_params: { port: 8200 },
      }),
    });
    expect(result.current.errorParams).toEqual({ port: 8200 });
    rerender({
      row: deployment({ status: "failed", error_key: "deployments.error.runtime_oom", error_params: {} }),
    });
    expect(result.current.errorKey).toBe("deployments.error.runtime_oom");
  });
});
