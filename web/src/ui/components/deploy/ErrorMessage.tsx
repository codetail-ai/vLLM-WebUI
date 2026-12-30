import type { CSSProperties, ReactNode } from "react";
import { WarningOctagon } from "@phosphor-icons/react";
import { colors, font, radius, sans } from "../../theme";

const cardStyle: CSSProperties = {
  display: "flex",
  gap: 16,
  alignItems: "flex-start",
  background: colors.dangerBg,
  border: `1px solid ${colors.danger}`,
  borderRadius: radius.card,
  padding: 24,
};

export function ErrorMessage({
  eyebrow,
  headline,
  body,
  actions,
  details,
}: {
  eyebrow: string;
  headline: string;
  body: string;
  actions?: ReactNode;
  details?: ReactNode;
}) {
  return (
    <div style={cardStyle}>
      <WarningOctagon size={22} weight="fill" color={colors.danger} style={{ flexShrink: 0 }} />
      <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, minWidth: 0 }}>
        <span
          style={{
            fontFamily: sans,
            fontSize: font.caps,
            fontWeight: 600,
            letterSpacing: 0.4,
            color: colors.danger,
          }}
        >
          {eyebrow}
        </span>
        <span style={{ fontFamily: sans, fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}>
          {headline}
        </span>
        <p style={{ margin: 0, fontFamily: sans, fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
          {body}
        </p>
        {actions && <div style={{ display: "flex", gap: 12, marginTop: 8 }}>{actions}</div>}
        {details}
      </div>
    </div>
  );
}
