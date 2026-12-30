import { useTranslation } from "react-i18next";
import type { DeploymentOut } from "../../../core/api/deployments";
import { colors, font } from "../../theme";
import { DangerConfirmDialog } from "../DangerConfirmDialog";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";

export function DeploymentDeleteDialog({
  deployment,
  open,
  requiresName,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  deployment: DeploymentOut;
  open: boolean;
  requiresName: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  if (!requiresName) {
    return (
      <DeleteConfirmDialog
        open={open}
        modelName={deployment.served_model_name}
        port={deployment.port}
        startedAt={deployment.started_at}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );
  }
  return (
    <DangerConfirmDialog
      open={open}
      eyebrow={t("deployments.delete.eyebrow")}
      title={t("deployments.delete.title", { modelName: deployment.served_model_name })}
      resourceName={deployment.served_model_name}
      nameLabel={t("deployments.delete.typeName", { name: deployment.served_model_name })}
      nameAriaLabel={t("deployments.delete.typeNameAria")}
      confirmLabel={t("deployments.delete.confirm")}
      cancelLabel={t("deployments.delete.cancel")}
      busyLabel={t("common.loading.deleting")}
      busy={busy}
      error={open ? error : null}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
        {t("deployments.delete.body")}
      </span>
    </DangerConfirmDialog>
  );
}
