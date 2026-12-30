import { CheckCircle } from "@phosphor-icons/react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { translateErrorKey } from "../../../core/i18n/errors";
import type { DeploymentOut } from "../../../core/api/deployments";
import { useApiAccess } from "../../../core/hooks/useApiAccess";
import { Button } from "../Button";
import { ApiAccessCard } from "../deployments/ApiAccessCard";
import { colors, font, radius, sans } from "../../theme";

export function SuccessCard({ deployment }: { deployment: DeploymentOut }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const noop = useCallback(() => {}, []);
  const { apiKey, servedModelName, baseUrl, errorKey, actions } = useApiAccess(
    deployment.id,
    deployment.port,
    noop,
  );
  const error = translateErrorKey(t, errorKey);

  return (
    <>
      <div
        style={{
          display: "flex",
          gap: 16,
          alignItems: "flex-start",
          background: colors.successBg,
          border: `1px solid ${colors.success}`,
          borderRadius: radius.card,
          padding: 24,
        }}
      >
        <CheckCircle size={22} weight="fill" color={colors.success} style={{ flexShrink: 0 }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
          <span
            style={{
              fontFamily: sans,
              fontSize: font.caps,
              fontWeight: 600,
              letterSpacing: 0.4,
              color: colors.success,
            }}
          >
            {t("deploy.success.eyebrow")}
          </span>
          <span
            style={{ fontFamily: sans, fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}
          >
            {t("deploy.success.headline", {
              model: deployment.served_model_name,
              port: deployment.port,
            })}
          </span>
          <p
            style={{
              margin: 0,
              fontFamily: sans,
              fontSize: font.body,
              lineHeight: 1.5,
              color: colors.textSecondary,
            }}
          >
            {t("deploy.success.body")}
          </p>
          <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
            <Button
              variant="primary"
              onClick={() =>
                navigate(`/playground?deployment=${encodeURIComponent(deployment.id)}`)
              }
            >
              {t("deploy.success.playground")}
            </Button>
            <Button variant="ghost" onClick={() => navigate("/deployments")}>
              {t("deploy.success.deployments")}
            </Button>
          </div>
        </div>
      </div>
      {apiKey !== null && servedModelName !== null && (
        <ApiAccessCard
          baseUrl={baseUrl}
          modelId={servedModelName}
          apiKey={apiKey}
          onRegenerate={actions.regenerate}
        />
      )}
      {error && <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{error}</p>}
    </>
  );
}
