import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { OverrideDiffEntry } from "../../../core/lib/overrides";
import { Button } from "../Button";
import { Modal } from "../Modal";
import { capsLabel, colors, font, mono, sans } from "../../theme";

const cell: CSSProperties = {
  padding: "6px 8px",
  borderBottom: `1px solid ${colors.border}`,
  fontFamily: mono,
  fontSize: font.caps,
  textAlign: "left",
  verticalAlign: "top",
  wordBreak: "break-all",
};

const headCell: CSSProperties = { ...cell, fontFamily: sans, ...capsLabel, color: colors.textSecondary };

export function RollbackDialog({
  open,
  diff,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  diff: OverrideDiffEntry[];
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const unset = t("deployments.detail.rollback.unset");
  return (
    <Modal open={open} onClose={onCancel} title={t("deployments.detail.rollback.title")} width={560}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
        <span style={{ fontFamily: sans, ...capsLabel, color: colors.textSecondary }}>
          {t("deployments.detail.rollback.eyebrow")}
        </span>
        <span style={{ fontFamily: sans, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
          {t("deployments.detail.rollback.title")}
        </span>
        <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
          {t("deployments.detail.rollback.intro")}
        </span>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={headCell}>{t("deployments.detail.rollback.key")}</th>
              <th style={headCell}>{t("deployments.detail.rollback.current")}</th>
              <th style={headCell}>{t("deployments.detail.rollback.lastGood")}</th>
            </tr>
          </thead>
          <tbody>
            {diff.map((entry) => (
              <tr key={entry.key}>
                <td style={{ ...cell, color: colors.textPrimary }}>{entry.key}</td>
                <td style={{ ...cell, color: colors.danger }}>{entry.current ?? unset}</td>
                <td style={{ ...cell, color: colors.success }}>{entry.lastGood ?? unset}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onCancel}>
            {t("deployments.detail.rollback.cancel")}
          </Button>
          <Button variant="primary" loadingText={t("common.loading.retrying")} onClick={onConfirm}>
            {t("deployments.detail.rollback.confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
