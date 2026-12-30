import { CheckCircle } from "@phosphor-icons/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { colors, font, radius, sans } from "../theme";

const DISMISS_MS = 4000;

export function Toast({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  useEffect(() => {
    if (message === null) return;
    const timer = window.setTimeout(onDismiss, DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  if (message === null) return null;
  return createPortal(
    <div
      role="status"
      style={{
        position: "fixed",
        right: 24,
        bottom: 24,
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "12px 16px",
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        boxShadow: "0 4px 12px rgba(28, 28, 28, 0.12)",
        fontFamily: sans,
        fontSize: font.body,
        color: colors.textPrimary,
      }}
    >
      <CheckCircle size={16} color={colors.success} weight="fill" />
      {message}
    </div>,
    document.body,
  );
}
