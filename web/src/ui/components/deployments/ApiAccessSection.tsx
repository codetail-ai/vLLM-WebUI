import { useTranslation } from "react-i18next";
import type { DeploymentOut } from "../../../core/api/deployments";
import { useApiAccess } from "../../../core/hooks/useApiAccess";
import { translateErrorKey } from "../../../core/i18n/errors";
import { colors, font } from "../../theme";
import { ApiAccessCard } from "./ApiAccessCard";

export function ApiAccessSection({
  deployment,
  onChanged,
}: {
  deployment: DeploymentOut;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { apiKey, servedModelName, baseUrl, errorKey, actions } = useApiAccess(
    deployment.id,
    deployment.port,
    onChanged,
  );
  const error = translateErrorKey(t, errorKey);

  if (apiKey === null || servedModelName === null) return null;

  return (
    <>
      <ApiAccessCard
        baseUrl={baseUrl}
        modelId={servedModelName}
        apiKey={apiKey}
        onRegenerate={actions.regenerate}
      />
      {error && <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{error}</p>}
    </>
  );
}
