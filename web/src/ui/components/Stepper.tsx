import type { CSSProperties } from "react";
import { Check } from "@phosphor-icons/react";
import { colors, font, mono, sans } from "../theme";

export type StepStatus = "done" | "active" | "pending";

export interface StepDef {
  key: string;
  label: string;
  sub: string;
  status: StepStatus;
}

const circleBase: CSSProperties = {
  width: 24,
  height: 24,
  borderRadius: 12,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};

function circleStyle(status: StepStatus): CSSProperties {
  if (status === "done") return { ...circleBase, background: colors.accent };
  if (status === "active") return { ...circleBase, border: `1.5px solid ${colors.accent}` };
  return { ...circleBase, border: `1px solid ${colors.border}` };
}

export function Stepper({ steps }: { steps: StepDef[] }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, width: "100%" }}>
      {steps.map((step, index) => (
        <div key={step.key} style={{ display: "contents" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={circleStyle(step.status)} data-testid={`step-circle-${step.key}`}>
              {step.status === "done" && <Check size={12} weight="bold" color={colors.textOnDark} />}
              {step.status === "active" && (
                <span
                  style={{ width: 8, height: 8, borderRadius: 4, background: colors.accent }}
                />
              )}
              {step.status === "pending" && (
                <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                  {index + 1}
                </span>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span
                style={{
                  fontFamily: sans,
                  fontSize: font.caps,
                  fontWeight: 600,
                  letterSpacing: 0.5,
                  color: step.status === "pending" ? colors.textSecondary : colors.textPrimary,
                }}
              >
                {step.label}
              </span>
              <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                {step.sub}
              </span>
            </div>
          </div>
          {index < steps.length - 1 && (
            <div style={{ flex: 1, height: 1, background: colors.border }} />
          )}
        </div>
      ))}
    </div>
  );
}
