import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ErrorBanner } from "./ErrorBanner";

describe("ErrorBanner", () => {
  it("renders port conflict copy with params and retries with the new port", async () => {
    const onRetry = vi.fn();
    render(
      <ErrorBanner
        errorKey="deployments.error.port_conflict"
        params={{ port: 8100 }}
        onRetry={onRetry}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText("DEPLOYMENT FAILED")).toBeInTheDocument();
    expect(screen.getByText("Port 8100 is already in use")).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText("8101"), "8102");
    await userEvent.click(screen.getByRole("button", { name: "Retry with a different port" }));
    expect(onRetry).toHaveBeenCalledWith(8102);
  });

  it("renders vram runtime copy without params and plain retry", async () => {
    const onRetry = vi.fn();
    render(
      <ErrorBanner
        errorKey="deployments.error.vram_insufficient"
        params={{}}
        onRetry={onRetry}
        onViewLog={() => {}}
      />,
    );
    expect(
      screen.getByText("The GPU ran out of memory while loading the model. Free up VRAM or choose a smaller model."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith(undefined);
  });

  it("renders port conflict range-exhausted copy with params", () => {
    const onRetry = vi.fn();
    render(
      <ErrorBanner
        errorKey="deployments.error.port_conflict"
        params={{ range_min: 8100, range_max: 8199 }}
        onRetry={onRetry}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText("DEPLOYMENT FAILED")).toBeInTheDocument();
    expect(screen.getByText("No free port available")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Every port between 8100 and 8199 is taken. Stop another deployment or enter a port manually."
      ),
    ).toBeInTheDocument();
  });

  it("renders health_timeout copy with interpolated timeout_seconds", () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.health_timeout"
        params={{ timeout_seconds: 1800 }}
        onRetry={() => {}}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText("Health check timed out")).toBeInTheDocument();
    expect(
      screen.getByText(
        "vLLM didn't become healthy within 1800 seconds. If this model just loads slowly, raise DEPLOY_HEALTH_TIMEOUT_SECONDS and retry.",
      ),
    ).toBeInTheDocument();
  });

  it("calls onViewLog", async () => {
    const onViewLog = vi.fn();
    render(
      <ErrorBanner
        errorKey="deployments.error.container_exited"
        params={{ exit_code: 137 }}
        onRetry={() => {}}
        onViewLog={onViewLog}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "View full log" }));
    expect(onViewLog).toHaveBeenCalledOnce();
  });

  it("shows the saved failure log in a collapsible block", async () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.container_exited"
        params={{ exit_code: 1 }}
        failureLog={"ERROR boom\nTraceback"}
        failedAt="2026-11-16T02:30:00+00:00"
        onRetry={() => {}}
        onViewLog={() => {}}
      />,
    );
    const summary = screen.getByText("Failure log");
    const details = summary.closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    await userEvent.click(summary);
    expect(details.open).toBe(true);
    expect(screen.getByText(/ERROR boom/)).toBeInTheDocument();
  });

  it("says so when no failure log was captured", () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.image_pull_failed"
        params={{ tag: "x" }}
        failureLog={null}
        onRetry={() => {}}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText("No container log was captured for this failure.")).toBeInTheDocument();
  });

  it("health timeout (still loading) offers increase-timeout retry prefilled with double", async () => {
    const onRetryWithTimeout = vi.fn();
    const onRetry = vi.fn();
    render(
      <ErrorBanner
        errorKey="deployments.error.health_timeout"
        params={{ timeout_seconds: 1800, timeout_minutes: 30, stalled: false }}
        onRetry={onRetry}
        onRetryWithTimeout={onRetryWithTimeout}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText(/still loading when the 30-minute startup timeout ran out/)).toBeInTheDocument();
    const input = screen.getByLabelText("Startup timeout (minutes)");
    expect(input).toHaveValue("60");
    await userEvent.clear(input);
    await userEvent.type(input, "90");
    await userEvent.click(screen.getByRole("button", { name: "Increase timeout & retry" }));
    expect(onRetryWithTimeout).toHaveBeenCalledWith(90);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith(undefined);
  });

  it("health timeout (stalled) uses the stalled copy", () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.health_timeout"
        params={{ timeout_seconds: 1800, timeout_minutes: 30, stalled: true }}
        onRetry={() => {}}
        onRetryWithTimeout={() => {}}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText(/looks stuck/)).toBeInTheDocument();
  });

  it("KV cache failure suggests the parsed max-model-len", () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.kv_cache_insufficient"
        params={{ max_model_len: 131072, suggested_max_model_len: 69632 }}
        onRetry={() => {}}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText(/Lower --max-model-len to 69632 or less/)).toBeInTheDocument();
  });

  it("the failure log scroll area is keyboard focusable", () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.container_exited"
        params={{ exit_code: 1 }}
        failureLog={"ERROR boom\nTraceback"}
        onRetry={() => {}}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByText(/ERROR boom/)).toHaveAttribute("tabindex", "0");
  });

  it("labels the port input", () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.port_conflict"
        params={{ port: 8100 }}
        onRetry={() => {}}
        onViewLog={() => {}}
      />,
    );
    expect(screen.getByRole("textbox", { name: "PORT" })).toBeInTheDocument();
  });

  it.each(["81o5", "0", "70000"])("blocks a retry with the invalid port %s and says why", async (port) => {
    const onRetry = vi.fn();
    render(
      <ErrorBanner
        errorKey="deployments.error.port_conflict"
        params={{ port: 8100 }}
        onRetry={onRetry}
        onViewLog={() => {}}
      />,
    );
    await userEvent.type(screen.getByPlaceholderText("8101"), port);
    expect(screen.getByRole("alert")).toHaveTextContent(/whole number|Must be between 1 and 65535/);
    expect(screen.getByRole("button", { name: "Retry with a different port" })).toBeDisabled();
  });

  it("blocks a retry with an invalid startup timeout", async () => {
    render(
      <ErrorBanner
        errorKey="deployments.error.health_timeout"
        params={{ timeout_minutes: 30 }}
        onRetry={vi.fn()}
        onRetryWithTimeout={vi.fn()}
        onViewLog={() => {}}
      />,
    );
    await userEvent.type(screen.getByLabelText("Startup timeout (minutes)"), "m");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a whole number.");
    expect(screen.getByRole("button", { name: "Increase timeout & retry" })).toBeDisabled();
  });
});
