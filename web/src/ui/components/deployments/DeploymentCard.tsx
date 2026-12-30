import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  DEPLOYMENT_CANCELLABLE_STATUSES,
  DEPLOYMENT_TRANSITIONAL_STATUSES,
  type DeploymentOut,
  type DeploymentStatus,
} from "../../../core/api/deployments";
import { Button } from "../Button";
import { StatusBadge } from "../StatusBadge";
import { FailureLog } from "../deploy/FailureLog";
import { resolveErrorMessageKeys } from "../../../core/lib/errorKeys";
import { formatPort } from "../../../core/lib/port";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

const labelStyle: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

export function DeploymentCard({
  deployment,
  status,
  errorKey,
  errorParams,
  repoId,
  busy,
  showLogs,
  onStop,
  onStart,
  onCancel,
  onRetry,
  onDelete,
  onToggleLogs,
  onOpenMetrics,
  onEdit,
  children,
}: {
  deployment: DeploymentOut;
  status: DeploymentStatus;
  errorKey: string | null;
  errorParams: DeploymentOut["error_params"];
  repoId: string;
  busy: boolean;
  showLogs: boolean;
  onStop: () => void;
  onStart: () => void;
  onCancel: () => void;
  onRetry: () => void;
  onDelete: () => void;
  onToggleLogs: () => void;
  onOpenMetrics: () => void;
  onEdit?: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const transitional = DEPLOYMENT_TRANSITIONAL_STATUSES.includes(status);
  const canViewLogs = status === "running" || status === "failed" || status === "stopped";
  const smoke = deployment.smoke_result;
  const errorShort = errorKey?.split(".").pop();
  const { headlineKey, bodyKey } = resolveErrorMessageKeys(errorKey, errorParams);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 20,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Link
            to={`/deployments/${deployment.id}`}
            style={{ fontFamily: mono, fontSize: font.lg, fontWeight: 500, color: colors.textPrimary }}
          >
            {deployment.served_model_name}
          </Link>
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
            <span style={labelStyle}>{t("deployments.card.repo")}</span> <span>{repoId}</span>
            {" · "}
            <span style={labelStyle}>{t("deployments.card.port")}</span> <span>{formatPort(deployment.port)}</span>
            {" · "}
            <span style={labelStyle}>{t("deployments.card.image")}</span>{" "}
            <span>{deployment.image_tag.split(":").pop()}</span>
          </span>
        </div>
        <StatusBadge status={status} />
      </div>
      {status === "failed" && errorShort && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: font.body, color: colors.danger }}>
            {t(headlineKey, errorParams ?? {})}
          </span>
          <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
            {t(bodyKey, errorParams ?? {})}
          </span>
          <FailureLog log={deployment.failure_log} failedAt={deployment.failed_at} />
        </div>
      )}
      {status === "running" && smoke && (
        <span
          style={{
            fontFamily: mono,
            fontSize: font.caps,
            color: smoke.ok ? colors.success : colors.danger,
          }}
        >
          {smoke.ok
            ? t("deployments.card.smokePassed", { latency: smoke.latency_ms })
            : t("deployments.card.smokeFailed")}
        </span>
      )}
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        {transitional ? (
          <>
            <span style={{ fontFamily: sans, fontSize: font.body, color: colors.textSecondary }}>
              {t("deployments.card.working")}
            </span>
            {DEPLOYMENT_CANCELLABLE_STATUSES.includes(status) && (
              <Button
                variant="danger"
                loading={busy}
                loadingText={t("common.loading.canceling")}
                onClick={onCancel}
              >
                {t("deployments.card.cancel")}
              </Button>
            )}
          </>
        ) : (
          <>
            {status === "running" && (
              <Button variant="ghost" loading={busy} loadingText={t("common.loading.stopping")} onClick={onStop}>
                {t("deployments.card.stop")}
              </Button>
            )}
            {status === "stopped" && (
              <Button variant="ghost" loading={busy} loadingText={t("common.loading.starting")} onClick={onStart}>
                {t("deployments.card.start")}
              </Button>
            )}
            {status === "failed" && (
              <Button variant="ghost" loading={busy} loadingText={t("common.loading.retrying")} onClick={onRetry}>
                {t("deployments.card.retry")}
              </Button>
            )}
            {onEdit && (
              <Button variant="ghost" disabled={busy} onClick={onEdit}>
                {t(status === "failed" ? "deployments.card.editRetry" : "deployments.card.edit")}
              </Button>
            )}
            {canViewLogs && (
              <Button variant="ghost" disabled={busy} onClick={onToggleLogs}>
                {t(showLogs ? "deployments.card.hideLogs" : "deployments.card.viewLogs")}
              </Button>
            )}
            {status === "running" && (
              <Button variant="ghost" disabled={busy} onClick={onOpenMetrics}>
                {t("deployments.card.metrics")}
              </Button>
            )}
          </>
        )}
        <Button variant="danger" disabled={busy || transitional} onClick={onDelete}>
          {t("deployments.card.delete")}
        </Button>
      </div>
      {children}
    </div>
  );
}
