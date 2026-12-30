import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./Button";
import { Modal } from "./Modal";
import { capsLabel, colors, font, mono, radius, sans } from "../theme";

export function DangerConfirmDialog({
  open,
  eyebrow,
  title,
  resourceName,
  nameLabel,
  nameAriaLabel,
  confirmLabel,
  cancelLabel,
  busyLabel,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  eyebrow: string;
  title: string;
  resourceName: string;
  nameLabel: string;
  nameAriaLabel: string;
  confirmLabel: string;
  cancelLabel: string;
  busyLabel?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const ready = typed.trim() === resourceName;
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);

  return (
    <Modal open={open} onClose={onCancel} title={title} width={460}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 6, height: 6, borderRadius: 999, background: colors.danger }} />
          <span style={{ fontFamily: sans, ...capsLabel, color: colors.danger }}>{eyebrow}</span>
        </span>
        <span style={{ fontFamily: sans, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
          {title}
        </span>
        {children}
        <label style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span style={{ fontSize: font.body, color: colors.textSecondary }}>{nameLabel}</span>
          <input
            aria-label={nameAriaLabel}
            value={typed}
            placeholder={resourceName}
            autoComplete="off"
            onChange={(event) => setTyped(event.target.value)}
            style={{
              padding: "9px 12px",
              background: colors.card,
              border: `1px solid ${colors.border}`,
              borderRadius: radius.btn,
              color: colors.textPrimary,
              fontFamily: mono,
              fontSize: font.body,
            }}
          />
        </label>
        {error && (
          <p role="alert" style={{ margin: 0, fontSize: font.body, color: colors.danger }}>
            {error}
          </p>
        )}
        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant="dangerSolid"
            disabled={!ready}
            loading={busy}
            loadingText={busyLabel}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
