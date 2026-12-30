import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import LoginPage from "./LoginPage";

const statusHandler = {
  method: "GET",
  path: "/api/auth/status",
  status: 200,
  body: { initialized: true, authenticated: false },
};

describe("LoginPage", () => {
  it("turns off mobile auto-capitalization on the username field", async () => {
    mockFetch([statusHandler]);
    renderWithProviders(<LoginPage />);
    const input = await screen.findByLabelText("Username");
    expect(input).toHaveAttribute("autocapitalize", "none");
    expect(input).toHaveAttribute("autocorrect", "off");
    expect(input).toHaveAttribute("spellcheck", "false");
  });

  it("posts username and password on submit", async () => {
    const fetchMock = mockFetch([
      statusHandler,
      { method: "POST", path: "/api/auth/login", status: 200, body: { status: "ok" } },
    ]);
    renderWithProviders(<LoginPage />);
    await userEvent.type(await screen.findByLabelText("Username"), "admin1");
    await userEvent.type(
      await screen.findByLabelText("Password"),
      "correct-horse-8",
    );
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/login",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ username: "admin1", password: "correct-horse-8" }),
        }),
      ),
    );
  });

  it("shows validation error when username or password is missing", async () => {
    const fetchMock = mockFetch([statusHandler]);
    renderWithProviders(<LoginPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Username and password are required.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the translated backend error on 401", async () => {
    mockFetch([
      statusHandler,
      {
        method: "POST",
        path: "/api/auth/login",
        status: 401,
        body: { detail: "auth.invalid_credentials" },
      },
    ]);
    renderWithProviders(<LoginPage />);
    await userEvent.type(await screen.findByLabelText("Username"), "admin1");
    await userEvent.type(await screen.findByLabelText("Password"), "wrong-pass");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Incorrect username or password.")).toBeInTheDocument();
  });

  it("toggles password visibility with the eye button", async () => {
    mockFetch([statusHandler]);
    renderWithProviders(<LoginPage />);
    const input = await screen.findByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    await userEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input).toHaveAttribute("type", "password");
  });
});
