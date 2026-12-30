import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useChangePassword } from "./useChangePassword";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function fill(result: { current: ReturnType<typeof useChangePassword> }, confirm: string) {
  act(() => {
    result.current.actions.setCurrentPassword("old-password");
    result.current.actions.setNewPassword("new-password");
    result.current.actions.setConfirm(confirm);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useChangePassword", () => {
  it("gives a validation error and sends no request when the new passwords do not match", () => {
    const fetchMock = mockFetch([]);
    const { result } = renderHook(() => useChangePassword(), { wrapper });

    fill(result, "different");
    act(() => {
      result.current.actions.submit();
    });

    expect(result.current.errorKey).toBe("validation.password_mismatch");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("editing the new password after submitting clears the mismatch message without waiting for the next submit", () => {
    mockFetch([]);
    const { result } = renderHook(() => useChangePassword(), { wrapper });

    fill(result, "different");
    act(() => {
      result.current.actions.submit();
    });
    expect(result.current.errorKey).toBe("validation.password_mismatch");

    act(() => {
      result.current.actions.setConfirm("still-typing");
    });
    expect(result.current.errorKey).toBeNull();
  });

  it("clears all three fields and marks success after the change", async () => {
    mockFetch([
      { method: "POST", path: "/api/auth/change-password", status: 200, body: {} },
    ]);
    const { result } = renderHook(() => useChangePassword(), { wrapper });

    fill(result, "new-password");
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.currentPassword).toBe("");
    expect(result.current.newPassword).toBe("");
    expect(result.current.confirm).toBe("");
    expect(result.current.errorKey).toBeNull();
  });

  it("gives the API error key on a failed submit and marks it as not a validation error", async () => {
    mockFetch([
      {
        method: "POST", path: "/api/auth/change-password", status: 401,
        body: { detail: "auth.invalid_password" },
      },
    ]);
    const { result } = renderHook(() => useChangePassword(), { wrapper });

    fill(result, "new-password");
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(result.current.errorKey).toBe("auth.invalid_password"));
    expect(result.current.currentPassword).toBe("old-password");
  });

  it("resubmitting after fixing the mismatch clears the validation error", async () => {
    mockFetch([
      { method: "POST", path: "/api/auth/change-password", status: 200, body: {} },
    ]);
    const { result } = renderHook(() => useChangePassword(), { wrapper });

    fill(result, "different");
    act(() => {
      result.current.actions.submit();
    });
    expect(result.current.errorKey).toBe("validation.password_mismatch");

    act(() => {
      result.current.actions.setConfirm("new-password");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.errorKey).toBeNull();
  });
});
