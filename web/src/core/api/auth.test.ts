import { describe, expect, it, vi } from "vitest";
import { changePassword, fetchAuthStatus, login } from "./auth";

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("auth api client", () => {
  it("fetchAuthStatus returns the parsed body", async () => {
    stubFetch(200, { initialized: true, authenticated: false });
    await expect(fetchAuthStatus()).resolves.toEqual({
      initialized: true,
      authenticated: false,
    });
  });

  it("login posts username and password as json", async () => {
    const fn = stubFetch(200, { status: "ok" });
    await login({ username: "admin", password: "secret-password" });
    expect(fn).toHaveBeenCalledWith(
      "/api/auth/login",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ username: "admin", password: "secret-password" }),
      }),
    );
  });

  it("throws ApiError carrying the backend key on failure", async () => {
    stubFetch(401, { detail: "auth.invalid_credentials" });
    await expect(login({ username: "admin", password: "bad" })).rejects.toMatchObject({
      key: "auth.invalid_credentials",
      status: 401,
    });
  });

  it("changePassword posts snake_case field names", async () => {
    const fn = stubFetch(200, { status: "ok" });
    await changePassword("old-pass", "new-pass");
    expect(fn).toHaveBeenCalledWith(
      "/api/auth/change-password",
      expect.objectContaining({
        body: JSON.stringify({ current_password: "old-pass", new_password: "new-pass" }),
      }),
    );
  });
});
