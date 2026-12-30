import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { EnvEditor } from "./EnvEditor";

function setup(value = "") {
  const onChange = vi.fn();
  render(<EnvEditor value={value} onChange={onChange} disabled={false} />);
  return { onChange };
}

describe("EnvEditor", () => {
  it("renders existing variable rows from the initial string", () => {
    setup("A=1\nB=2");
    const keys = screen.getAllByLabelText("variable name") as HTMLInputElement[];
    expect(keys.map((k) => k.value)).toEqual(["A", "B"]);
  });

  it("calls back with a KEY=VALUE string after a row is added and filled in", async () => {
    const { onChange } = setup("");
    await userEvent.click(screen.getByRole("button", { name: "Add variable" }));
    await userEvent.type(screen.getByLabelText("variable name"), "HF_HUB_OFFLINE");
    await userEvent.type(screen.getByLabelText("variable value"), "1");
    expect(onChange).toHaveBeenLastCalledWith("HF_HUB_OFFLINE=1");
  });

  it("warns about reserved keys and invalid names", () => {
    setup("CUDA_VISIBLE_DEVICES=1\nlower=x");
    expect(screen.getByText("Set by WebUI; cannot be overridden")).toBeInTheDocument();
    expect(
      screen.getByText("Use uppercase letters, digits and _, not starting with a digit"),
    ).toBeInTheDocument();
  });

  it("removes a row", async () => {
    const { onChange } = setup("A=1\nB=2");
    await userEvent.click(screen.getAllByRole("button", { name: "Remove variable" })[0]);
    expect(onChange).toHaveBeenLastCalledWith("B=2");
  });

  it("rebuilds the variable rows when value is changed externally (prefilled after mount)", () => {
    const onChange = vi.fn();
    const { rerender } = render(<EnvEditor value="" onChange={onChange} disabled={false} />);
    expect(screen.queryByLabelText("variable name")).toBeNull();
    rerender(<EnvEditor value="A=1" onChange={onChange} disabled={false} />);
    expect((screen.getByLabelText("variable name") as HTMLInputElement).value).toBe("A");
    expect((screen.getByLabelText("variable value") as HTMLInputElement).value).toBe("1");
  });

  it("does not rebuild the variable rows when its own input changes value", async () => {
    function Harness() {
      const [value, setValue] = useState("");
      return <EnvEditor value={value} onChange={setValue} disabled={false} />;
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Add variable" }));
    await userEvent.click(screen.getByRole("button", { name: "Add variable" }));
    expect(screen.getAllByLabelText("variable name")).toHaveLength(2);

    await userEvent.type(screen.getAllByLabelText("variable name")[0], "A");

    expect(screen.getAllByLabelText("variable name")).toHaveLength(2);
  });
});
