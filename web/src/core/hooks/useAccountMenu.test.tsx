import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useAccountMenu } from "./useAccountMenu";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const authBody = { initialized: true, authenticated: true, username: "operator1" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useAccountMenu", () => {
  it("returns the account name and the GPU name parts without the vendor prefix", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: authBody },
      {
        method: "GET",
        path: "/api/hardware",
        status: 200,
        body: {
          status: "ok",
          gpus: [{ index: 0, name: "NVIDIA GeForce RTX 4090" }, { index: 1, name: "NVIDIA GeForce RTX 4090" }],
          total_vram_gb: 48,
          driver_version: "550.0",
        },
      },
    ]);
    const { result } = renderHook(() => useAccountMenu(), { wrapper });

    await waitFor(() => expect(result.current.username).toBe("operator1"));
    await waitFor(() => expect(result.current.hardwareLoaded).toBe(true));
    expect(result.current.gpu).toEqual({ count: 2, name: "RTX 4090", totalVramGb: 48 });
  });

  it("hardwareLoaded is true but gpu is null when hardware detection fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: authBody },
      {
        method: "GET",
        path: "/api/hardware",
        status: 200,
        body: { status: "driver_missing", gpus: [], total_vram_gb: 0, driver_version: "" },
      },
    ]);
    const { result } = renderHook(() => useAccountMenu(), { wrapper });

    await waitFor(() => expect(result.current.hardwareLoaded).toBe(true));
    expect(result.current.gpu).toBeNull();
  });

  it("logging out calls the logout endpoint", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: authBody },
      {
        method: "GET",
        path: "/api/hardware",
        status: 200,
        body: { status: "ok", gpus: [], total_vram_gb: 0, driver_version: "" },
      },
      { method: "POST", path: "/api/auth/logout", status: 200, body: {} },
    ]);
    const { result } = renderHook(() => useAccountMenu(), { wrapper });
    await waitFor(() => expect(result.current.username).toBe("operator1"));

    act(() => {
      result.current.actions.logout();
    });

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).endsWith("/api/auth/logout")),
      ).toBe(true),
    );
  });

  it("hardwareLoaded is false and gpu is null until the hardware query returns", () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: authBody },
      {
        method: "GET",
        path: "/api/hardware",
        status: 200,
        body: { status: "ok", gpus: [], total_vram_gb: 0, driver_version: "" },
      },
    ]);
    const { result } = renderHook(() => useAccountMenu(), { wrapper });

    expect(result.current.hardwareLoaded).toBe(false);
    expect(result.current.gpu).toBeNull();
  });

  it("pressing log out again while it is in progress does not send a second request", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: authBody },
      {
        method: "GET",
        path: "/api/hardware",
        status: 200,
        body: { status: "ok", gpus: [], total_vram_gb: 0, driver_version: "" },
      },
      { method: "POST", path: "/api/auth/logout", status: 200, body: {}, wait: new Promise(() => {}) },
    ]);
    const logoutCalls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/auth/logout")).length;
    const { result } = renderHook(() => useAccountMenu(), { wrapper });
    await waitFor(() => expect(result.current.username).toBe("operator1"));

    act(() => {
      result.current.actions.logout();
    });
    await waitFor(() => expect(logoutCalls()).toBe(1));

    act(() => {
      result.current.actions.logout();
    });
    await Promise.resolve();

    expect(logoutCalls()).toBe(1);
  });
});
