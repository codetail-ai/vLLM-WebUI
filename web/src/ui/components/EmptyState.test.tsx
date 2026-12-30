import { Stack } from "@phosphor-icons/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("shows the title, description, and CTA", async () => {
    const onClick = vi.fn();
    render(
      <EmptyState
        icon={Stack}
        title="No deployments yet"
        body="Pick a model to deploy."
        action={{ label: "Browse recipes", onClick }}
      />,
    );
    expect(screen.getByText("No deployments yet")).toBeInTheDocument();
    expect(screen.getByText("Pick a model to deploy.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Browse recipes" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("renders no button without an action", () => {
    render(<EmptyState icon={Stack} title="Empty" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
