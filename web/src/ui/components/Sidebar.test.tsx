import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { makeHardware } from "../../test/recipeFixtures";
import { renderWithProviders } from "../../test/render";
import { Sidebar } from "./Sidebar";

const hardwareHandler = {
  method: "GET",
  path: "/api/hardware",
  status: 200,
  body: makeHardware(),
};

const statusHandler = {
  method: "GET",
  path: "/api/auth/status",
  status: 200,
  body: { initialized: true, authenticated: true, username: "operator-1" },
};

describe("Sidebar", () => {
  it("links the recipes nav item to /recipes", () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<Sidebar />);
    expect(screen.getByRole("link", { name: "Recipes" })).toHaveAttribute("href", "/recipes");
  });

  it("renders the account menu trigger instead of a settings nav link", async () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<Sidebar />);
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("keeps host gpu out of the sidebar body until the account menu is opened", () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<Sidebar />);
    expect(screen.queryByText("Host GPU")).not.toBeInTheDocument();
  });

  it("the child route /deployments/:id still marks Deployments active, and the home item is active only on an exact / match", () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<Sidebar />, { route: "/deployments/abc" });
    expect(screen.getByRole("link", { name: "Deployments" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
  });
});
