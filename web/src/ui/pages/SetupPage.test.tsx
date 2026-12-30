import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import SetupPage from "./SetupPage";

const statusHandler = {
  method: "GET",
  path: "/api/auth/status",
  status: 200,
  body: { initialized: false, authenticated: false },
};

async function gotoCreateStep() {
  await userEvent.click(
    await screen.findByRole("button", { name: "Create admin account" }),
  );
}

describe("SetupPage", () => {
  it("turns off mobile auto-capitalization on the username field", async () => {
    mockFetch([statusHandler]);
    renderWithProviders(<SetupPage />);
    await gotoCreateStep();
    const input = await screen.findByLabelText("Username");
    expect(input).toHaveAttribute("autocapitalize", "none");
    expect(input).toHaveAttribute("autocorrect", "off");
    expect(input).toHaveAttribute("spellcheck", "false");
  });

  it("shows the welcome step first and reveals the form on continue", async () => {
    mockFetch([statusHandler]);
    renderWithProviders(<SetupPage />);
    expect(await screen.findByText("Welcome to vLLM WebUI")).toBeInTheDocument();
    expect(screen.getByText("Deploy models")).toBeInTheDocument();
    expect(screen.getByText("Monitor deployments")).toBeInTheDocument();
    expect(screen.getByText("Run benchmarks")).toBeInTheDocument();
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    await gotoCreateStep();
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();
  });

  it("shows a mismatch error without calling the api", async () => {
    const fetchMock = mockFetch([statusHandler]);
    renderWithProviders(<SetupPage />);
    await gotoCreateStep();
    await userEvent.type(await screen.findByLabelText("Username"), "operator1");
    await userEvent.type(screen.getByLabelText("Password"), "correct-horse-8");
    await userEvent.type(screen.getByLabelText("Confirm password"), "different-pass");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Passwords do not match.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/auth/setup", expect.anything());
  });

  it("posts the username and password when both fields match", async () => {
    const fetchMock = mockFetch([
      statusHandler,
      { method: "POST", path: "/api/auth/setup", status: 200, body: { status: "ok" } },
    ]);
    renderWithProviders(<SetupPage />);
    await gotoCreateStep();
    await userEvent.type(await screen.findByLabelText("Username"), "operator1");
    await userEvent.type(screen.getByLabelText("Password"), "correct-horse-8");
    await userEvent.type(screen.getByLabelText("Confirm password"), "correct-horse-8");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/setup",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ username: "operator1", password: "correct-horse-8" }),
        }),
      ),
    );
  });

  it("surfaces the backend username validation error", async () => {
    mockFetch([
      statusHandler,
      {
        method: "POST",
        path: "/api/auth/setup",
        status: 400,
        body: { detail: "auth.username_invalid" },
      },
    ]);
    renderWithProviders(<SetupPage />);
    await gotoCreateStep();
    await userEvent.type(await screen.findByLabelText("Username"), "ab");
    await userEvent.type(screen.getByLabelText("Password"), "correct-horse-8");
    await userEvent.type(screen.getByLabelText("Confirm password"), "correct-horse-8");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Username must be 4–32 lowercase letters or numbers.")).toBeInTheDocument();
  });

  it("shows the unreachable card instead of the welcome step when status fails", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 500, body: {} }]);
    renderWithProviders(<SetupPage />);

    expect(await screen.findByText("Cannot reach the server")).toBeInTheDocument();
    expect(screen.queryByText("Welcome to vLLM WebUI")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
