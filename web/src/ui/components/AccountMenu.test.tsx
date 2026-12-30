import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { makeHardware } from "../../test/recipeFixtures";
import { renderWithProviders } from "../../test/render";
import { useUnsavedChangesGuard } from "../lib/useUnsavedChangesGuard";
import { AccountMenu } from "./AccountMenu";

function DirtyEditor() {
  useUnsavedChangesGuard(true, "Unsaved changes. Leave?");
  return null;
}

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
  body: { initialized: true, authenticated: true, username: "operator1" },
};

const logoutHandler = {
  method: "POST",
  path: "/api/auth/logout",
  status: 200,
  body: { status: "ok" },
};

async function openMenu() {
  await userEvent.click(await screen.findByRole("button", { name: "Account menu" }));
}

describe("AccountMenu", () => {
  it("shows the username on a single line on the trigger", async () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<AccountMenu />);
    const trigger = await screen.findByRole("button", { name: "Account menu" });
    await waitFor(() => expect(trigger).toHaveTextContent("operator1"));
    expect(within(trigger).getAllByText("operator1")).toHaveLength(1);
  });

  it("shows the username on a single line in the opened menu header", async () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<AccountMenu />);
    await openMenu();
    const header = await screen.findByRole("menu");
    expect(within(header).getAllByText("operator1")).toHaveLength(1);
  });

  it("shows host gpu count, short name and total vram once opened", async () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<AccountMenu />);
    await openMenu();
    expect(await screen.findByText("1× RTX 4090 · 24 GB")).toBeInTheDocument();
  });

  it("shows the no-gpu label when detection fails", async () => {
    mockFetch([
      {
        ...hardwareHandler,
        body: makeHardware({
          status: "no_gpu",
          gpus: [],
          total_vram_gb: 0,
          driver_version: null,
          error_key: "hardware.no_gpu.driver_missing",
        }),
      },
      statusHandler,
    ]);
    renderWithProviders(<AccountMenu />);
    await openMenu();
    expect(await screen.findByText("No GPU detected")).toBeInTheDocument();
  });

  it("posts to the logout endpoint when logging out", async () => {
    const fetchMock = mockFetch([hardwareHandler, statusHandler, logoutHandler]);
    renderWithProviders(<AccountMenu />);
    await openMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Log Out" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/logout",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("asks before logging out while there are unsaved edits", async () => {
    const fetchMock = mockFetch([hardwareHandler, statusHandler, logoutHandler]);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(
      <>
        <DirtyEditor />
        <AccountMenu />
      </>,
    );
    await openMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Log Out" }));
    expect(confirmSpy).toHaveBeenCalledWith("Unsaved changes. Leave?");
    expect(fetchMock).not.toHaveBeenCalledWith("/api/auth/logout", expect.anything());

    confirmSpy.mockReturnValue(true);
    await openMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Log Out" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/logout",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    confirmSpy.mockRestore();
  });

  it("navigates to /settings from the account settings item", async () => {
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(
      <Routes>
        <Route path="/" element={<AccountMenu />} />
        <Route path="/settings" element={<h1>Settings page</h1>} />
      </Routes>,
    );
    await openMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Settings page" })).toBeInTheDocument();
  });

  it("opens the about link in a new tab", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<AccountMenu />);
    await openMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "About" }));
    expect(open).toHaveBeenCalledWith(
      "https://github.com/codetail-ai/vLLM-WebUI",
      "_blank",
      "noopener,noreferrer",
    );
  });
});
