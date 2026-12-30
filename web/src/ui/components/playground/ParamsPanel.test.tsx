import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Sampling } from "../../../core/hooks/usePlaygroundSession";
import { ParamsPanel } from "./ParamsPanel";

const DEFAULT: Sampling = { temperature: null, topP: null, maxTokens: null };

function setup(sampling: Sampling = DEFAULT, stream = true) {
  const props = {
    onSystemPrompt: vi.fn(),
    onSampling: vi.fn(),
    onReset: vi.fn(),
    onStream: vi.fn(),
  };
  render(
    <ParamsPanel systemPrompt="" promptChanged={false} sampling={sampling} stream={stream} {...props} />,
  );
  return props;
}

describe("ParamsPanel", () => {
  it("shows Model default three times and disables every slider when nothing is customized", () => {
    setup();
    expect(screen.getAllByText("Model default")).toHaveLength(3);
    for (const slider of screen.getAllByRole("slider")) expect(slider).toBeDisabled();
  });

  it("slider range attributes", () => {
    setup();
    const [temp, topP, max] = screen.getAllByRole("slider");
    expect(temp).toHaveAttribute("min", "0");
    expect(temp).toHaveAttribute("max", "2");
    expect(temp).toHaveAttribute("step", "0.1");
    expect(topP).toHaveAttribute("min", "0.05");
    expect(topP).toHaveAttribute("max", "1");
    expect(topP).toHaveAttribute("step", "0.05");
    expect(max).toHaveAttribute("min", "1");
    expect(max).toHaveAttribute("max", "4096");
    expect(max).toHaveAttribute("step", "1");
  });

  it("turning on customization calls onSampling with the starting value", async () => {
    const p = setup();
    await userEvent.setup().click(screen.getByRole("switch", { name: "Customize Temperature" }));
    expect(p.onSampling).toHaveBeenCalledWith("temperature", 0.7);
  });

  it("turning off customization calls it with null", async () => {
    const p = setup({ ...DEFAULT, temperature: 1.2 });
    await userEvent.setup().click(screen.getByRole("switch", { name: "Customize Temperature" }));
    expect(p.onSampling).toHaveBeenCalledWith("temperature", null);
  });

  it("dragging the slider calls it with the new value once customized", () => {
    const p = setup({ ...DEFAULT, temperature: 1.2 });
    const slider = screen.getAllByRole("slider")[0];
    expect(slider).toBeEnabled();
    fireEvent.change(slider, { target: { value: "1.5" } });
    expect(p.onSampling).toHaveBeenCalledWith("temperature", 1.5);
  });

  it("pressing Reset defaults calls onReset", async () => {
    const p = setup();
    await userEvent.setup().click(screen.getByRole("button", { name: "Reset defaults" }));
    expect(p.onReset).toHaveBeenCalled();
  });

  it("the streaming switch calls onStream with false", async () => {
    const p = setup();
    await userEvent.setup().click(screen.getByRole("switch", { name: "Stream output" }));
    expect(p.onStream).toHaveBeenCalledWith(false);
  });
});
