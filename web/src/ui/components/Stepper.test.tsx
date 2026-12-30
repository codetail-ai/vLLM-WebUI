import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Stepper } from "./Stepper";

const STEPS = [
  { key: "download", label: "MODEL DOWNLOAD", sub: "14.6 GB / 27.2 GB", status: "active" as const },
  { key: "pull", label: "PULL IMAGE", sub: "waiting", status: "pending" as const },
  { key: "start", label: "START CONTAINER", sub: "waiting", status: "pending" as const },
  { key: "health", label: "HEALTH CHECK", sub: "waiting", status: "pending" as const },
];

describe("Stepper", () => {
  it("renders every step's label and sub text", () => {
    render(<Stepper steps={STEPS} />);
    expect(screen.getByText("MODEL DOWNLOAD")).toBeInTheDocument();
    expect(screen.getByText("14.6 GB / 27.2 GB")).toBeInTheDocument();
    expect(screen.getByText("PULL IMAGE")).toBeInTheDocument();
    expect(screen.getAllByText("waiting")).toHaveLength(3);
  });

  it("numbers pending steps starting from 1", () => {
    render(<Stepper steps={STEPS} />);
    expect(screen.getByTestId("step-circle-pull")).toHaveTextContent("2");
    expect(screen.getByTestId("step-circle-start")).toHaveTextContent("3");
    expect(screen.getByTestId("step-circle-health")).toHaveTextContent("4");
  });

  it("shows a checkmark icon for done steps and no number for active steps", () => {
    const steps = [
      { key: "download", label: "MODEL DOWNLOAD", sub: "27.2 GB", status: "done" as const },
      { key: "pull", label: "PULL IMAGE", sub: "pulling", status: "active" as const },
    ];
    render(<Stepper steps={steps} />);
    expect(screen.getByTestId("step-circle-download").querySelector("svg")).toBeInTheDocument();
    expect(screen.getByTestId("step-circle-pull")).not.toHaveTextContent("2");
  });
});
