import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";
import { FakeEventSource } from "../test/fakeEventSource";
import { mockFetch } from "../test/mockFetch";
import { makeHardware } from "../test/recipeFixtures";
import { renderWithProviders } from "../test/render";

const hardwareHandler = {
  method: "GET",
  path: "/api/hardware",
  status: 200,
  body: makeHardware(),
};

const deploymentsHandler = {
  method: "GET",
  path: "/api/deployments",
  status: 200,
  body: [],
};

const recipesHandler = {
  method: "GET",
  path: "/api/recipes",
  status: 200,
  body: { source: { repo: "r", commit: "c", synced_at: "s" }, recipes: [] },
};

function statusHandler(initialized: boolean, authenticated: boolean) {
  return {
    method: "GET",
    path: "/api/auth/status",
    status: 200,
    body: { initialized, authenticated },
  };
}

describe("AppRoutes", () => {
  it("redirects to first-time setup when not initialized", async () => {
    mockFetch([statusHandler(false, false)]);
    renderWithProviders(<AppRoutes />);
    expect(
      await screen.findByRole("heading", { name: "Welcome to vLLM WebUI" }),
    ).toBeInTheDocument();
  });

  it("redirects to login when initialized but unauthenticated", async () => {
    mockFetch([statusHandler(true, false)]);
    renderWithProviders(<AppRoutes />);
    expect(
      await screen.findByRole("heading", { name: "Sign in to continue" }),
    ).toBeInTheDocument();
  });

  it("shows the dashboard when authenticated", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([statusHandler(true, true), hardwareHandler, deploymentsHandler, recipesHandler]);
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  });

  it("shows the sidebar with every page linked", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([statusHandler(true, true), hardwareHandler, deploymentsHandler, recipesHandler]);
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Recipes" })).toHaveAttribute("href", "/recipes");
    expect(screen.getByRole("link", { name: "Playground" })).toHaveAttribute(
      "href",
      "/playground",
    );
    expect(screen.getByRole("link", { name: "Benchmarks" })).toHaveAttribute("href", "/benchmarks");
  });

  it("logs out from the sidebar", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([
      statusHandler(true, true),
      hardwareHandler,
      deploymentsHandler,
      recipesHandler,
      { method: "POST", path: "/api/auth/logout", status: 200, body: { status: "ok" } },
    ]);
    renderWithProviders(<AppRoutes />);
    await userEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Log Out" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/logout",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });
});
