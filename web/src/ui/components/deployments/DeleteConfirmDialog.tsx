import { useTranslation } from "react-i18next";
import { Button } from "../Button";
import { Modal } from "../Modal";
import { capsLabel, colors, font, mono, sans } from "../../theme";
import { formatPort } from "../../../core/lib/port";
import { formatUptime } from "../../lib/formatUptime";

export function DeleteConfirmDialog({
  open,
  modelName,
  port,
  startedAt,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  modelName: string;
  port: number;
  startedAt: string | null;
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onCancel} title={t("deployments.delete.eyebrow")} width={460}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 16,
          padding: 24,
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 6, height: 6, borderRadius: 999, background: colors.danger }} />
          <span
            style={{
              fontFamily: sans,
              ...capsLabel,
              color: colors.danger,
            }}
          >
            {t("deployments.delete.eyebrow")}
          </span>
        </span>
        <span style={{ fontFamily: sans, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
          {t("deployments.delete.title", { modelName })}
        </span>
        <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
          {t("deployments.delete.body")}
        </span>
        <span
          style={{
            fontFamily: mono,
            fontSize: font.caps,
            color: colors.textSecondary,
          }}
        >
          {startedAt
            ? t("deployments.delete.detail", {
                uptime: formatUptime(startedAt, Date.now(), 3).toUpperCase(),
                port: formatPort(port),
              })
            : t("deployments.delete.detailNoUptime", { port: formatPort(port) })}
        </span>
        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onCancel}>
            {t("deployments.delete.cancel")}
          </Button>
          <Button
            variant="dangerSolid"
            loadingText={t("common.loading.deleting")}
            onClick={onConfirm}
          >
            {t("deployments.delete.confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
