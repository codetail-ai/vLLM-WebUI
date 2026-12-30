import * as Dialog from "@radix-ui/react-dialog";
import { X } from "@phosphor-icons/react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { METRICS_RANGES, type MetricsRange } from "../../../core/api/metrics";
import { colors, font, mono, radius, sans } from "../../theme";

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(28, 28, 28, 0.35)",
  zIndex: 10,
};

const panelStyle: CSSProperties = {
  position: "fixed",
  top: 0,
  right: 0,
  bottom: 0,
  zIndex: 11,
  boxSizing: "border-box",
  width: "min(640px, 100vw)",
  display: "flex",
  flexDirection: "column",
  background: colors.card,
  color: colors.textPrimary,
  borderLeft: `1px solid ${colors.border}`,
  boxShadow: "0 16px 48px rgba(28, 28, 28, 0.18)",
};

const rangeButton = (active: boolean): CSSProperties => ({
  padding: "4px 10px",
  border: `1px solid ${active ? colors.accent : colors.border}`,
  borderRadius: radius.btn,
  background: active ? colors.accent : "transparent",
  color: active ? colors.textOnDark : colors.textPrimary,
  fontFamily: mono,
  fontSize: font.caps,
  cursor: "pointer",
});

export function MetricsRangeToggle({
  range,
  onSelectRange,
}: {
  range: MetricsRange;
  onSelectRange: (range: MetricsRange) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("metrics.range.label")} style={{ display: "flex", gap: 4 }}>
      {METRICS_RANGES.map((r) => (
        <button
          key={r}
          aria-pressed={range === r}
          onClick={() => onSelectRange(r)}
          style={rangeButton(range === r)}
        >
          {t(`metrics.range.${r}`)}
        </button>
      ))}
    </div>
  );
}

export function MetricsDrawer({
  open,
  title,
  subtitle,
  range,
  onSelectRange,
  isPending,
  isError,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  range: MetricsRange;
  onSelectRange: (range: MetricsRange) => void;
  isPending: boolean;
  isError: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay style={overlayStyle} />
        <Dialog.Content aria-describedby={undefined} style={panelStyle}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 16,
              padding: "20px 24px",
              borderBottom: `1px solid ${colors.border}`,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <Dialog.Title
                style={{ margin: 0, fontFamily: mono, fontSize: font.lg, fontWeight: 500 }}
              >
                {title}
              </Dialog.Title>
              {subtitle && (
                <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary }}>
                  {subtitle}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <MetricsRangeToggle range={range} onSelectRange={onSelectRange} />
              <Dialog.Close
                aria-label={t("metrics.close")}
                style={{
                  display: "inline-flex",
                  padding: 6,
                  border: "1px solid transparent",
                  borderRadius: radius.btn,
                  background: "transparent",
                  color: colors.textSecondary,
                  cursor: "pointer",
                }}
              >
                <X size={18} />
              </Dialog.Close>
            </div>
          </div>
          <div
            style={{ flex: 1, overflowY: "auto", padding: 24, display: "flex", flexDirection: "column", gap: 24 }}
          >
            {isPending ? (
              <p style={{ margin: 0, fontFamily: mono, fontSize: font.body, color: colors.textSecondary }}>
                {t("metrics.loading")}
              </p>
            ) : isError ? (
              <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{t("metrics.error")}</p>
            ) : (
              <>
                <p style={{ margin: 0, fontSize: font.caps, color: colors.textSecondary }}>
                  {t("metrics.retentionNote")}
                </p>
                {children}
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
