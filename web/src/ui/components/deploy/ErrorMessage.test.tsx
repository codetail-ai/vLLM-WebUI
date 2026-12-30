import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ErrorMessage } from "./ErrorMessage";

describe("ErrorMessage", () => {
  it("renders eyebrow, headline, body and actions", () => {
    render(
      <ErrorMessage
        eyebrow="DEPLOYMENT FAILED"
        headline="Port 8000 is already in use"
        body="Another process is listening."
        actions={<button>Retry</button>}
      />,
    );
    expect(screen.getByText("DEPLOYMENT FAILED")).toBeInTheDocument();
    expect(screen.getByText("Port 8000 is already in use")).toBeInTheDocument();
    expect(screen.getByText("Another process is listening.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
