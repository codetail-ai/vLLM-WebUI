import { useTranslation } from "react-i18next";
import type { OverrideChange, OverrideValues } from "../../../core/hooks/useDeployLifecycle";
import { Button } from "../Button";
import { Modal } from "../Modal";
import { capsLabel, colors, font, mono, sans } from "../../theme";

const FIELD_LABEL_KEYS: Record<keyof OverrideValues, string> = {
  port: "deploy.target.port",
  servedModelName: "deploy.servedModelName",
  maxModelLen: "deploy.maxModelLen",
  gpuMemoryUtilization: "deploy.gpuMemoryUtilization",
  extraArgs: "deploy.extraArgs",
  startupTimeoutMinutes: "deploy.startupTimeout",
  imageTag: "deploy.image.label",
  env: "deploy.env.label",
};

export function ApplyChangesDialog({
  open,
  modelName,
  running,
  changes,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  modelName: string;
  running: boolean;
  changes: OverrideChange[];
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const show = (value: string) => value.trim() || t("deploy.edit.dialog.unset");
  return (
    <Modal open={open} onClose={onCancel} title={t("deploy.edit.dialog.eyebrow")} width={520}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
        <span style={{ fontFamily: sans, ...capsLabel, color: colors.warning }}>
          {t("deploy.edit.dialog.eyebrow")}
        </span>
        <span style={{ fontFamily: sans, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
          {t("deploy.edit.dialog.title", { model: modelName })}
        </span>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {changes.map((change) => (
            <li
              key={change.field}
              style={{ display: "flex", flexWrap: "wrap", gap: 8, fontFamily: mono, fontSize: font.caps }}
            >
              <span style={{ color: colors.textSecondary }}>{t(FIELD_LABEL_KEYS[change.field])}</span>
              <span style={{ color: colors.textSecondary, textDecoration: "line-through" }}>
                {show(change.from)}
              </span>
              <span style={{ color: colors.textSecondary }}>→</span>
              <span style={{ color: colors.textPrimary }}>{show(change.to)}</span>
            </li>
          ))}
        </ul>
        <span style={{ fontSize: font.body, lineHeight: 1.5, color: running ? colors.warning : colors.textSecondary }}>
          {t(running ? "deploy.edit.dialog.restartWarning" : "deploy.edit.dialog.rebuildNote")}
        </span>
        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
          <Button variant="ghost" onClick={onCancel}>
            {t("deploy.edit.dialog.cancel")}
          </Button>
          <Button variant="primary" loadingText={t("common.loading.retrying")} onClick={onConfirm}>
            {t("deploy.edit.dialog.confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
