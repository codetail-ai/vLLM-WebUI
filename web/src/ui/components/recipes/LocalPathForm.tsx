import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { DownloadOut } from "../../../core/api/models";
import { useLocalPathRegister } from "../../../core/hooks/useLocalPathRegister";
import { translateErrorKey } from "../../../core/i18n/errors";
import { Button } from "../Button";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

const sectionLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

export function LocalPathForm({
  recipeId,
  variantName,
  onRegistered,
}: {
  recipeId: string;
  variantName: string;
  onRegistered: (download: DownloadOut) => void;
}) {
  const { t } = useTranslation();
  const { path, canSubmit, errorKey, isPending, actions } = useLocalPathRegister({
    recipeId,
    variantName,
    onRegistered,
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 24,
        flex: 1,
      }}
    >
      <span style={sectionLabel}>{t("deploy.localPath.title")}</span>
      <input
        aria-label={t("deploy.localPath.title")}
        value={path}
        onChange={(e) => actions.setPath(e.target.value)}
        placeholder={t("deploy.localPath.placeholder")}
        style={{
          boxSizing: "border-box",
          padding: "10px 14px",
          background: colors.bgSidebar,
          color: colors.textPrimary,
          border: `1px solid ${colors.border}`,
          borderRadius: radius.btn,
          fontFamily: mono,
          fontSize: font.body,
          outline: "none",
        }}
      />
      {errorKey && (
        <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>
          {translateErrorKey(t, errorKey)}
        </p>
      )}
      <Button
        variant="primary"
        loading={isPending}
        loadingText={t("deploy.localPath.validating")}
        disabled={!canSubmit}
        onClick={actions.submit}
        style={{ alignSelf: "flex-start" }}
      >
        {t("deploy.localPath.submit")}
      </Button>
    </div>
  );
}
