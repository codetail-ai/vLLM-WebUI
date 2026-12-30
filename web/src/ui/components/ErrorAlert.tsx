import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { translateErrorKey } from "../../core/i18n/errors";
import { colors, font } from "../theme";
import { Button } from "./Button";

export function ErrorAlert({
  errorKey,
  params,
  message,
  onRetry,
  style,
}: {
  errorKey?: string | null;
  params?: Record<string, unknown>;
  message?: string;
  onRetry?: () => void;
  style?: CSSProperties;
}) {
  const { t } = useTranslation();
  const text = message ?? translateErrorKey(t, errorKey ?? null, params);
  if (!text) return null;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, ...style }}>
      <p role="alert" style={{ margin: 0, fontSize: font.body, color: colors.danger }}>
        {text}
      </p>
      {onRetry && (
        <Button variant="ghost" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}
