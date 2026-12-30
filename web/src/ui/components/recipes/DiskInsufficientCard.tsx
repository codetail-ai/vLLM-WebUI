import { useTranslation } from "react-i18next";
import { colors, font, radius, sans } from "../../theme";
import { ErrorMessage } from "../deploy/ErrorMessage";

export function DiskInsufficientCard({
  neededGb,
  freeGb,
  onChooseAnother,
}: {
  neededGb: number;
  freeGb: number;
  onChooseAnother: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ErrorMessage
      eyebrow={t("deploy.diskError.eyebrow")}
      headline={t("deploy.diskError.headline")}
      body={t("deploy.diskError.body", { needed: neededGb.toFixed(0), free: freeGb.toFixed(0) })}
      actions={
        <button
          onClick={onChooseAnother}
          style={{
            padding: "9px 16px",
            background: "transparent",
            border: `1px solid ${colors.borderStrong}`,
            borderRadius: radius.btn,
            color: colors.textPrimary,
            fontFamily: sans,
            fontSize: font.body,
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          {t("deploy.diskError.action")}
        </button>
      }
    />
  );
}
