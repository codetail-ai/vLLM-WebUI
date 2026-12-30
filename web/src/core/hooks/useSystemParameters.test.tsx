import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SystemParameter } from "../api/parameters";
import { mockFetch } from "../../test/mockFetch";
import { useSystemParameters } from "./useSystemParameters";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const param = (over: Partial<SystemParameter>): SystemParameter => ({
  key: "deploy_port_min",
  type: "int",
  value: 8100,
  default: 8100,
  source: "default",
  read_only: false,
  min: 1024,
  max: 65535,
  ...over,
});

const list = [
  param({}),
  param({ key: "vllm_default_version", type: "string", value: "0.25.0", default: "0.25.0", min: null, max: null }),
  param({ key: "models_volume", type: "string", value: "", default: "", read_only: true, min: null, max: null }),
];

const getHandler = { method: "GET", path: "/api/settings/parameters", status: 200, body: { parameters: list } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSystemParameters", () => {
  it("counts unsaved changes after editing and stops counting a field restored to its original value", async () => {
    mockFetch([getHandler]);
    const { result } = renderHook(() => useSystemParameters(), { wrapper });
    await waitFor(() => expect(result.current.parameters).toHaveLength(3));

    act(() => result.current.actions.setDraft("deploy_port_min", "8200"));
    expect(result.current.dirtyCount).toBe(1);
    expect(result.current.parameters[0]).toMatchObject({ draft: "8200", dirty: true });

    act(() => result.current.actions.setDraft("deploy_port_min", "8100"));
    expect(result.current.dirtyCount).toBe(0);
  });

  it("saves only the changed keys and converts integer fields to numbers", async () => {
    const saved = [param({ value: 8200, source: "db" }), list[1], list[2]];
    const fetchMock = mockFetch([
      getHandler,
      { method: "PUT", path: "/api/settings/parameters", status: 200, body: { parameters: saved } },
    ]);
    const { result } = renderHook(() => useSystemParameters(), { wrapper });
    await waitFor(() => expect(result.current.parameters).toHaveLength(3));

    act(() => result.current.actions.setDraft("deploy_port_min", "8200"));
    await act(() => result.current.actions.save());

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/settings/parameters",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ deploy_port_min: 8200 }) }),
    );
    await waitFor(() => expect(result.current.dirtyCount).toBe(0));
    expect(result.current.parameters[0]).toMatchObject({ value: 8200, source: "db", draft: "8200" });
  });

  it("attaches per-field errors to their rows and clears them when the field is edited", async () => {
    mockFetch([
      getHandler,
      {
        method: "PUT",
        path: "/api/settings/parameters",
        status: 400,
        body: {
          detail: "settings.invalid",
          fields: { deploy_port_min: { key: "settings.out_of_range", params: { min: 1024, max: 65535 } } },
        },
      },
    ]);
    const { result } = renderHook(() => useSystemParameters(), { wrapper });
    await waitFor(() => expect(result.current.parameters).toHaveLength(3));

    act(() => result.current.actions.setDraft("deploy_port_min", "80"));
    await act(() => result.current.actions.save().catch(() => undefined));

    await waitFor(() =>
      expect(result.current.parameters[0].error).toEqual({
        key: "settings.out_of_range",
        params: { min: 1024, max: 65535 },
      }),
    );
    expect(result.current.errorKey).toBe("settings.invalid");
    expect(result.current.dirtyCount).toBe(1);

    act(() => result.current.actions.setDraft("deploy_port_min", "8000"));
    expect(result.current.parameters[0].error).toBeNull();
  });

  it("cancel discards all edits and errors", async () => {
    mockFetch([getHandler]);
    const { result } = renderHook(() => useSystemParameters(), { wrapper });
    await waitFor(() => expect(result.current.parameters).toHaveLength(3));

    act(() => result.current.actions.setDraft("vllm_default_version", "0.26.0"));
    act(() => result.current.actions.cancel());
    expect(result.current.dirtyCount).toBe(0);
    expect(result.current.parameters[1].draft).toBe("0.25.0");
  });
});
