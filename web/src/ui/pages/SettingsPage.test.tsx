import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation, useNavigate } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { makeHardware } from "../../test/recipeFixtures";
import { renderWithProviders } from "../../test/render";
import SettingsPage from "./SettingsPage";

function LocationProbe() {
  const navigate = useNavigate();
  return (
    <>
      <span data-testid="location">{useLocation().pathname}</span>
      <button onClick={() => navigate("/settings")}>return to settings</button>
    </>
  );
}

async function fillForm(current: string, next: string, confirm: string) {
  await userEvent.type(screen.getByLabelText("Current password"), current);
  await userEvent.type(screen.getByLabelText("New password"), next);
  await userEvent.type(screen.getByLabelText("Confirm new password"), confirm);
  await userEvent.click(screen.getByRole("button", { name: "Save password" }));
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
  body: { initialized: true, authenticated: true, username: "operator-1" },
};

describe("SettingsPage", () => {
  it("changes the password and shows success", async () => {
    const fetchMock = mockFetch([
      {
        method: "POST",
        path: "/api/auth/change-password",
        status: 200,
        body: { status: "ok" },
      },
      hardwareHandler,
      statusHandler,
    ]);
    renderWithProviders(<SettingsPage />);
    await fillForm("correct-horse-8", "brand-new-pass-9", "brand-new-pass-9");
    expect(await screen.findByText("Password changed.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/change-password",
      expect.objectContaining({
        body: JSON.stringify({
          current_password: "correct-horse-8",
          new_password: "brand-new-pass-9",
        }),
      }),
    );
  });

  it("shows a mismatch error without calling the api", async () => {
    const fetchMock = mockFetch([hardwareHandler, statusHandler]);
    renderWithProviders(<SettingsPage />);
    await fillForm("correct-horse-8", "brand-new-pass-9", "different-pass");
    expect(await screen.findByText("Passwords do not match.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/auth/change-password",
      expect.anything(),
    );
  });

  it("shows the backend error when the current password is wrong", async () => {
    mockFetch([
      {
        method: "POST",
        path: "/api/auth/change-password",
        status: 401,
        body: { detail: "auth.invalid_password" },
      },
      hardwareHandler,
      statusHandler,
    ]);
    renderWithProviders(<SettingsPage />);
    await fillForm("wrong-pass", "brand-new-pass-9", "brand-new-pass-9");
    expect(await screen.findByText("Incorrect password.")).toBeInTheDocument();
  });

  it("signs out of all devices after confirming", async () => {
    const fetchMock = mockFetch([
      { method: "POST", path: "/api/auth/logout-all", status: 200, body: { status: "ok" } },
      parametersHandler,
      hardwareHandler,
      statusHandler,
    ]);
    renderWithProviders(<SettingsPage />);
    await userEvent.click(screen.getByRole("button", { name: "Sign out of all devices" }));
    expect(fetchMock).not.toHaveBeenCalledWith("/api/auth/logout-all", expect.anything());
    await userEvent.click(await screen.findByRole("button", { name: "Sign out everywhere" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/logout-all",
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });
});

const parameters = [
  {
    key: "deploy_port_min", type: "int", value: 8100, default: 8100,
    source: "default", read_only: false, min: 1024, max: 65535,
  },
  {
    key: "vllm_default_version", type: "string", value: "0.26.0", default: "0.25.0",
    source: "env", read_only: false, min: null, max: null,
  },
  {
    key: "models_volume", type: "string", value: "vllm-models", default: "",
    source: "env", read_only: true, min: null, max: null,
  },
];

const parametersHandler = {
  method: "GET",
  path: "/api/settings/parameters",
  status: 200,
  body: { parameters },
};

describe("SettingsPage system parameters", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows values with default hints and keeps read-only rows disabled", async () => {
    mockFetch([parametersHandler, hardwareHandler, statusHandler]);
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByLabelText("Default vLLM version")).toHaveValue("0.26.0");
    expect(screen.getByText("Default: 0.25.0")).toBeInTheDocument();
    expect(screen.getByLabelText("Models volume")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("shows a secret token masked and switches to a password box once a new value is typed", async () => {
    const secret = {
      key: "hf_token", type: "secret", value: "hf_***nop", default: "",
      source: "db", read_only: false, min: null, max: null,
    };
    const fetchMock = mockFetch([
      {
        method: "PUT", path: "/api/settings/parameters", status: 200,
        body: { parameters: [...parameters, secret] },
      },
      { ...parametersHandler, body: { parameters: [...parameters, secret] } },
      hardwareHandler,
      statusHandler,
    ]);
    renderWithProviders(<SettingsPage />);
    const input = await screen.findByLabelText("HuggingFace access token");
    expect(input).toHaveValue("hf_***nop");
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByText(/Stored encrypted and shown masked/)).toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.type(input, "hf_new");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/settings/parameters",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ hf_token: "hf_new" }) }),
      ),
    );
  });

  it("counts unsaved changes, saves only dirty keys, and cancel restores", async () => {
    const fetchMock = mockFetch([
      {
        method: "PUT",
        path: "/api/settings/parameters",
        status: 200,
        body: { parameters: [{ ...parameters[0], value: 8200, source: "db" }, ...parameters.slice(1)] },
      },
      parametersHandler,
      hardwareHandler,
      statusHandler,
    ]);
    renderWithProviders(<SettingsPage />);
    const input = await screen.findByLabelText("Deployment port range — minimum");
    await userEvent.clear(input);
    await userEvent.type(input, "8300");
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(input).toHaveValue(8100);

    await userEvent.clear(input);
    await userEvent.type(input, "8200");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/settings/parameters",
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ deploy_port_min: 8200 }) }),
      ),
    );
    expect(await screen.findByLabelText("Deployment port range — minimum")).toHaveValue(8200);
    expect(screen.queryByText("1 unsaved change")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("System parameters saved.");
  });

  it("shows per-field errors from the backend", async () => {
    mockFetch([
      {
        method: "PUT",
        path: "/api/settings/parameters",
        status: 400,
        body: {
          detail: "settings.invalid",
          fields: {
            deploy_port_min: {
              key: "settings.port_range_excludes_deployments",
              params: { ports: "8150" },
            },
          },
        },
      },
      parametersHandler,
      hardwareHandler,
      statusHandler,
    ]);
    renderWithProviders(<SettingsPage />);
    const input = await screen.findByLabelText("Deployment port range — minimum");
    await userEvent.clear(input);
    await userEvent.type(input, "8160");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText("Existing deployments use ports 8150; keep them inside the range."),
    ).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Some values are invalid. Nothing was saved.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("asks before leaving through a link with unsaved changes", async () => {
    mockFetch([parametersHandler, hardwareHandler, statusHandler]);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(
      <>
        <SettingsPage />
        <LocationProbe />
      </>,
      { route: "/settings" },
    );
    const input = await screen.findByLabelText("Default vLLM version");
    await userEvent.click(screen.getAllByRole("link")[1]);
    expect(confirmSpy).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "return to settings" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/settings");

    await userEvent.type(input, "1");
    await userEvent.click(screen.getAllByRole("link")[1]);
    expect(confirmSpy).toHaveBeenCalledWith(
      "You have unsaved system parameter changes. Leave this page and discard them?",
    );
    expect(screen.getByTestId("location")).toHaveTextContent("/settings");

    confirmSpy.mockReturnValue(true);
    await userEvent.click(screen.getAllByRole("link")[1]);
    expect(screen.getByTestId("location")).not.toHaveTextContent("/settings");
  });
});
