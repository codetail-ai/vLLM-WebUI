import * as Dialog from "@radix-ui/react-dialog";
import type { CSSProperties, ReactNode } from "react";
import { colors, radius } from "../theme";

const srOnly: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "rgba(28, 28, 28, 0.35)",
  zIndex: 10,
};

export function Modal({
  open,
  onClose,
  title,
  width = 480,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  width?: number;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay data-testid="modal-overlay" style={overlayStyle}>
          <Dialog.Content
            aria-describedby={undefined}
            style={{
              boxSizing: "border-box",
              width,
              maxWidth: "90vw",
              maxHeight: "80vh",
              display: "flex",
              flexDirection: "column",
              overflowY: "auto",
              background: colors.card,
              color: colors.textPrimary,
              border: `1px solid ${colors.border}`,
              borderRadius: radius.lg,
              boxShadow: "0 16px 48px rgba(28, 28, 28, 0.18)",
            }}
          >
            <Dialog.Title style={srOnly}>{title}</Dialog.Title>
            {children}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
