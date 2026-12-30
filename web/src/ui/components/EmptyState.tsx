import type { Icon } from "@phosphor-icons/react";
import { colors, font } from "../theme";
import { Button } from "./Button";

export function EmptyState({
  icon: StateIcon,
  title,
  body,
  action,
}: {
  icon: Icon;
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 24,
        padding: "80px 0",
      }}
    >
      <StateIcon size={44} color={colors.textSoft} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
          {title}
        </span>
        {body && (
          <span
            style={{
              fontSize: font.body,
              color: colors.textSecondary,
              maxWidth: 360,
              textAlign: "center",
            }}
          >
            {body}
          </span>
        )}
      </div>
      {action && (
        <Button variant="primary" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
