import { Stack } from "@phosphor-icons/react";
import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { translateErrorKey } from "../../core/i18n/errors";
import type { DeploymentOut } from "../../core/api/deployments";
import { useDeploymentRow } from "../../core/hooks/useDeploymentRow";
import { useDeploymentsList } from "../../core/hooks/useDeploymentsList";
import { EmptyState } from "../components/EmptyState";
import { ErrorAlert } from "../components/ErrorAlert";
import { AppShell } from "../components/Sidebar";
import { LogPanel } from "../components/deploy/LogPanel";
import { ApiAccessSection } from "../components/deployments/ApiAccessSection";
import { DeploymentDeleteDialog } from "../components/deployments/DeploymentDeleteDialog";
import { DeploymentCard } from "../components/deployments/DeploymentCard";
import { DeploymentMetricsDrawer } from "../components/deployments/DeploymentMetricsDrawer";
import { colors, font, mono } from "../theme";

const monoLine: CSSProperties = { fontFamily: mono, fontSize: font.body, color: colors.textSecondary };


function DeploymentRow({
  deployment,
  repoId,
  onChanged,
}: {
  deployment: DeploymentOut;
  repoId: string;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    status, errorKey, errorParams, busy, actionErrorKey,
    showLogs, logs, confirmingDelete, deleteRequiresName, actions,
  } = useDeploymentRow(deployment, onChanged);
  const actionError = translateErrorKey(t, actionErrorKey);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const editParams = new URLSearchParams({
    recipe: deployment.recipe_id, variant: deployment.variant_name, edit: "1",
  });

  return (
    <>
      <DeploymentCard
        deployment={deployment}
        status={status}
        errorKey={errorKey}
        errorParams={errorParams}
        repoId={repoId}
        busy={busy}
        showLogs={showLogs}
        onStop={actions.stop}
        onStart={actions.start}
        onCancel={actions.cancel}
        onRetry={actions.retry}
        onDelete={actions.openDelete}
        onToggleLogs={actions.toggleLogs}
        onOpenMetrics={() => setMetricsOpen(true)}
        onEdit={() => navigate(`/deploy?${editParams.toString()}`)}
      >
        {actionError && (
          <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{actionError}</p>
        )}
        {status === "running" && (
          <ApiAccessSection deployment={deployment} onChanged={onChanged} />
        )}
        {showLogs && (
          <div style={{ display: "flex", height: "min(480px, 60vh)" }}>
            <LogPanel logs={logs} status={status} downloadName={`${deployment.served_model_name}.log`} />
          </div>
        )}
      </DeploymentCard>
      <DeploymentDeleteDialog
        deployment={deployment}
        open={confirmingDelete}
        requiresName={deleteRequiresName}
        busy={busy}
        error={actionError}
        onConfirm={actions.confirmDelete}
        onCancel={actions.closeDelete}
      />
      <DeploymentMetricsDrawer
        deployment={metricsOpen ? deployment : null}
        onClose={() => setMetricsOpen(false)}
      />
    </>
  );
}

export default function DeploymentsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { rows, isPending, isError, actions } = useDeploymentsList();

  return (
    <AppShell>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
            {t("deployments.title")}
          </h1>
          <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
            {t("deployments.subtitle")}
          </span>
        </div>
        <span style={monoLine}>{t("deployments.count", { n: rows.length })}</span>
      </header>
      <main style={{ display: "flex", flexDirection: "column", gap: 16, padding: "24px 32px 32px" }}>
        {isPending ? (
          <p style={monoLine}>{t("deployments.loading")}</p>
        ) : isError ? (
          <ErrorAlert message={t("deployments.error")} onRetry={actions.retryLoad} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Stack}
            title={t("deployments.empty.title")}
            body={t("deployments.empty.body")}
            action={{ label: t("deployments.empty.cta"), onClick: () => navigate("/recipes") }}
          />
        ) : (
          rows.map((row) => (
            <DeploymentRow
              key={row.id}
              deployment={row}
              repoId={actions.repoIdFor(row.recipe_id, row.variant_name)}
              onChanged={actions.refresh}
            />
          ))
        )}
      </main>
    </AppShell>
  );
}
