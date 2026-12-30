import { useTranslation } from "react-i18next";
import { Button } from "../Button";
import { Modal } from "../Modal";
import { capsLabel, colors, font, sans } from "../../theme";

export function RedownloadConfirmDialog({
  open,
  modelId,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  modelId: string;
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onCancel} title={t("deploy.redownload.dialog.eyebrow")} width={460}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 6, height: 6, borderRadius: 999, background: colors.danger }} />
          <span
            style={{
              fontFamily: sans,
              ...capsLabel,
              color: colors.danger,
            }}
          >
            {t("deploy.redownload.dialog.eyebrow")}
          </span>
        </span>
        <span style={{ fontFamily: sans, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
          {t("deploy.redownload.dialog.title", { model: modelId })}
        </span>
        <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
          {t("deploy.redownload.dialog.body")}
        </span>
        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onCancel}>
            {t("deploy.redownload.dialog.cancel")}
          </Button>
          <Button
            variant="dangerSolid"
            loadingText={t("common.loading.downloading")}
            onClick={onConfirm}
          >
            {t("deploy.redownload.dialog.confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
