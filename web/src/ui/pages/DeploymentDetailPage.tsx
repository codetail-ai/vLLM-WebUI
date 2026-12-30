import { ArrowLeft } from "@phosphor-icons/react";
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  DEPLOYMENT_CANCELLABLE_STATUSES,
  DEPLOYMENT_TRANSITIONAL_STATUSES,
  type DeploymentDetailOut,
  type DeploymentStatus,
} from "../../core/api/deployments";
import { useDeploymentDetail } from "../../core/hooks/useDeploymentDetail";
import { useDeploymentRow } from "../../core/hooks/useDeploymentRow";
import { translateErrorKey } from "../../core/i18n/errors";
import { resolveErrorMessageKeys } from "../../core/lib/errorKeys";
import { flattenOverrides, overridesDiff } from "../../core/lib/overrides";
import { formatPort } from "../../core/lib/port";
import { Button } from "../components/Button";
import { ErrorAlert } from "../components/ErrorAlert";
import { AppShell } from "../components/Sidebar";
import { StatusBadge } from "../components/StatusBadge";
import { FailureLog } from "../components/deploy/FailureLog";
import { LogPanel } from "../components/deploy/LogPanel";
import { ApiAccessSection } from "../components/deployments/ApiAccessSection";
import { DeploymentDeleteDialog } from "../components/deployments/DeploymentDeleteDialog";
import { DeploymentMetricsPanel } from "../components/deployments/DeploymentMetricsDrawer";
import { RollbackDialog } from "../components/deployments/RollbackDialog";
import { formatStartupCommand } from "../lib/formatStartupCommand";
import { formatUptime } from "../lib/formatUptime";
import { useCopyFeedback } from "../lib/useCopyFeedback";
import { capsLabel, colors, font, mono, radius, sans } from "../theme";

const TABS = ["overview", "params", "logs", "metrics", "api"] as const;
type Tab = (typeof TABS)[number];

function isTab(value: string | null): value is Tab {
  return value !== null && (TABS as readonly string[]).includes(value);
}

const monoLine: CSSProperties = { fontFamily: mono, fontSize: font.body, color: colors.textSecondary };
const label: CSSProperties = { fontFamily: sans, ...capsLabel, color: colors.textSecondary };
const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 16,
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.card,
  padding: 24,
};

const tabStyle = (active: boolean): CSSProperties => ({
  padding: "10px 2px",
  background: "transparent",
  border: "none",
  borderBottom: `2px solid ${active ? colors.accent : "transparent"}`,
  color: active ? colors.textPrimary : colors.textSecondary,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: active ? 600 : 500,
  cursor: "pointer",
});

const deepButton: CSSProperties = {
  padding: "4px 10px",
  background: "transparent",
  border: `1px solid ${colors.textOnDeepMuted}`,
  borderRadius: radius.btn,
  color: colors.textOnDeep,
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 500,
  cursor: "pointer",
};

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <dt style={label}>{name}</dt>
      <dd style={{ margin: 0, fontFamily: mono, fontSize: font.body, color: colors.textPrimary, wordBreak: "break-all" }}>
        {children}
      </dd>
    </div>
  );
}

function Overview({
  deployment,
  status,
  errorKey,
  errorParams,
  repoId,
  canRollback,
  onRollback,
}: {
  deployment: DeploymentDetailOut;
  status: DeploymentStatus;
  errorKey: string | null;
  errorParams: DeploymentDetailOut["error_params"];
  repoId: string;
  canRollback: boolean;
  onRollback: () => void;
}) {
  const { t } = useTranslation();
  const { headlineKey, bodyKey } = resolveErrorMessageKeys(errorKey, errorParams);
  const smoke = deployment.smoke_result;
  const timeout = deployment.engine_overrides?.startup_timeout_minutes;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {status === "failed" && errorKey && (
        <div
          role="alert"
          style={{ ...card, gap: 8, background: colors.dangerBg, borderColor: colors.danger }}
        >
          <span style={{ fontSize: font.body, fontWeight: 600, color: colors.danger }}>
            {t(headlineKey, errorParams ?? {})}
          </span>
          <span style={{ fontSize: font.body, color: colors.textPrimary }}>{t(bodyKey, errorParams ?? {})}</span>
          {canRollback && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: font.body, color: colors.textPrimary }}>
                {t("deployments.detail.rollback.body")}
              </span>
              <Button variant="ghost" onClick={onRollback}>
                {t("deployments.detail.rollback.action")}
              </Button>
            </div>
          )}
          <FailureLog log={deployment.failure_log} failedAt={deployment.failed_at} />
        </div>
      )}
      <div style={card}>
        <dl
          style={{
            margin: 0,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
            gap: 20,
          }}
        >
          <Field name={t("deployments.detail.fields.repo")}>{repoId}</Field>
          <Field name={t("deployments.detail.fields.port")}>{formatPort(deployment.port)}</Field>
          <Field name={t("deployments.detail.fields.gpus")}>
            {deployment.gpu_indices.length > 0 ? deployment.gpu_indices.join(", ") : "—"}
          </Field>
          <Field name={t("deployments.detail.fields.image")}>{deployment.image_tag}</Field>
          <Field name={t("deployments.detail.fields.uptime")}>
            {status === "running" && deployment.started_at
              ? formatUptime(deployment.started_at, Date.now(), 2)
              : "—"}
          </Field>
          <Field name={t("deployments.detail.fields.startupTimeout")}>
            {timeout
              ? t("deployments.detail.startupTimeoutValue", { minutes: timeout })
              : t("deployments.detail.startupTimeoutDefault")}
          </Field>
          <Field name={t("deployments.detail.fields.smoke")}>
            {smoke ? (
              <span style={{ color: smoke.ok ? colors.success : colors.danger }}>
                {smoke.ok
                  ? t("deployments.card.smokePassed", { latency: smoke.latency_ms })
                  : t("deployments.card.smokeFailed")}
              </span>
            ) : (
              "—"
            )}
          </Field>
          <Field name={t("deployments.detail.fields.modelPath")}>
            {deployment.model_path || t("deployments.detail.modelPathNone")}
          </Field>
        </dl>
      </div>
    </div>
  );
}

function Params({ deployment }: { deployment: DeploymentDetailOut }) {
  const { t } = useTranslation();
  const { copiedId, copy } = useCopyFeedback();
  const rows = flattenOverrides(deployment.engine_overrides);
  const command = formatStartupCommand(deployment.command);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={card}>
        <span style={label}>{t("deployments.detail.params.overrides")}</span>
        {rows.length === 0 ? (
          <span style={{ fontSize: font.body, color: colors.textSecondary }}>
            {t("deployments.detail.params.none")}
          </span>
        ) : (
          <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "max-content 1fr", gap: "8px 24px" }}>
            {rows.map(([key, value]) => (
              <div key={key} style={{ display: "contents" }}>
                <dt style={{ fontFamily: mono, fontSize: font.body, color: colors.textSecondary }}>{key}</dt>
                <dd style={{ margin: 0, fontFamily: mono, fontSize: font.body, color: colors.textPrimary, wordBreak: "break-all" }}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <div style={card}>
        <span style={label}>{t("deployments.detail.params.command")}</span>
        {deployment.command.length === 0 ? (
          <span style={{ fontSize: font.body, color: colors.textSecondary }}>
            {t("deployments.detail.params.commandUnavailable")}
          </span>
        ) : (
          <>
            <div style={{ background: colors.bgDeep, borderRadius: radius.card, overflow: "hidden" }}>
              <div style={{ display: "flex", justifyContent: "flex-end", padding: "10px 16px 0" }}>
                <button
                  aria-label={t("deployments.detail.params.copyAria")}
                  onClick={() => copy("command", command)}
                  style={deepButton}
                >
                  {t(copiedId === "command" ? "deployments.api.copied" : "deployments.api.copy")}
                </button>
              </div>
              <pre
                data-testid="startup-command"
                tabIndex={0}
                style={{
                  margin: 0,
                  padding: "8px 16px 16px",
                  overflowX: "auto",
                  fontFamily: mono,
                  fontSize: font.caps,
                  lineHeight: 1.7,
                  color: colors.textOnDeep,
                }}
              >
                {command}
              </pre>
            </div>
            <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
              {t("deployments.detail.params.commandNote", { image: deployment.image_tag })}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function DetailBody({
  deployment,
  repoId,
  onChanged,
}: {
  deployment: DeploymentDetailOut;
  repoId: string;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const tab: Tab = isTab(requested) ? requested : "overview";
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const backToList = useCallback(() => navigate("/deployments"), [navigate]);
  const {
    status, errorKey, errorParams, busy, actionErrorKey,
    showLogs, logs, confirmingDelete, deleteRequiresName, actions,
  } = useDeploymentRow(deployment, onChanged, backToList);
  const actionError = translateErrorKey(t, actionErrorKey);
  const transitional = DEPLOYMENT_TRANSITIONAL_STATUSES.includes(status);
  const diff = overridesDiff(deployment.engine_overrides, deployment.last_good_overrides);
  const canRollback = status === "failed" && deployment.last_good_overrides != null && diff.length > 0;

  const wantLogs = tab === "logs";
  useEffect(() => {
    if (wantLogs !== showLogs) actions.toggleLogs();
  }, [wantLogs, showLogs, actions]);

  const editParams = new URLSearchParams({
    recipe: deployment.recipe_id, variant: deployment.variant_name, edit: "1",
  });
  const selectTab = (next: Tab) => {
    setSearchParams(next === "overview" ? {} : { tab: next }, { replace: true });
  };

  return (
    <>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 16,
          flexWrap: "wrap",
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <Link
            to="/deployments"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: font.caps, color: colors.accent }}
          >
            <ArrowLeft size={14} />
            {t("deployments.detail.back")}
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <h1 style={{ margin: 0, fontFamily: mono, fontWeight: 600, fontSize: font.title, color: colors.textPrimary }}>
              {deployment.served_model_name}
            </h1>
            <StatusBadge status={status} />
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {transitional && DEPLOYMENT_CANCELLABLE_STATUSES.includes(status) && (
            <Button variant="danger" loading={busy} loadingText={t("common.loading.canceling")} onClick={actions.cancel}>
              {t("deployments.card.cancel")}
            </Button>
          )}
          {status === "running" && (
            <Button variant="ghost" loading={busy} loadingText={t("common.loading.stopping")} onClick={actions.stop}>
              {t("deployments.card.stop")}
            </Button>
          )}
          {status === "stopped" && (
            <Button variant="ghost" loading={busy} loadingText={t("common.loading.starting")} onClick={actions.start}>
              {t("deployments.card.start")}
            </Button>
          )}
          {status === "failed" && (
            <Button variant="ghost" loading={busy} loadingText={t("common.loading.retrying")} onClick={actions.retry}>
              {t("deployments.card.retry")}
            </Button>
          )}
          {!transitional && (
            <Button variant="ghost" disabled={busy} onClick={() => navigate(`/deploy?${editParams.toString()}`)}>
              {t(status === "failed" ? "deployments.card.editRetry" : "deployments.card.edit")}
            </Button>
          )}
          <Button variant="danger" disabled={busy || transitional} onClick={actions.openDelete}>
            {t("deployments.card.delete")}
          </Button>
        </div>
      </header>
      <div
        role="tablist"
        aria-label={t("deployments.detail.tabsLabel")}
        style={{ display: "flex", gap: 24, padding: "0 32px", borderBottom: `1px solid ${colors.border}` }}
      >
        {TABS.map((key) => (
          <button
            key={key}
            role="tab"
            id={`deployment-tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`deployment-panel-${key}`}
            onClick={() => selectTab(key)}
            style={tabStyle(tab === key)}
          >
            {t(`deployments.detail.tabs.${key}`)}
          </button>
        ))}
      </div>
      <main
        role="tabpanel"
        id={`deployment-panel-${tab}`}
        aria-labelledby={`deployment-tab-${tab}`}
        style={{ display: "flex", flexDirection: "column", gap: 16, padding: "24px 32px 32px" }}
      >
        {actionError && !confirmingDelete && (
          <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{actionError}</p>
        )}
        {tab === "overview" && (
          <Overview
            deployment={deployment}
            status={status}
            errorKey={errorKey}
            errorParams={errorParams}
            repoId={repoId}
            canRollback={canRollback && !busy}
            onRollback={() => setRollbackOpen(true)}
          />
        )}
        {tab === "params" && <Params deployment={deployment} />}
        {tab === "logs" && (
          <div style={{ display: "flex", height: "min(640px, 70vh)" }}>
            <LogPanel logs={logs} status={status} downloadName={`${deployment.served_model_name}.log`} />
          </div>
        )}
        {tab === "metrics" && <DeploymentMetricsPanel deploymentId={deployment.id} />}
        {tab === "api" &&
          (status === "running" ? (
            <ApiAccessSection deployment={deployment} onChanged={onChanged} />
          ) : (
            <p style={monoLine}>{t("deployments.detail.apiNotRunning")}</p>
          ))}
      </main>
      <DeploymentDeleteDialog
        deployment={deployment}
        open={confirmingDelete}
        requiresName={deleteRequiresName}
        busy={busy}
        error={actionError}
        onConfirm={actions.confirmDelete}
        onCancel={actions.closeDelete}
      />
      <RollbackDialog
        open={rollbackOpen}
        diff={diff}
        onConfirm={async () => {
          await actions.rollback();
          setRollbackOpen(false);
        }}
        onCancel={() => setRollbackOpen(false)}
      />
    </>
  );
}

export default function DeploymentDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { deployment, isPending, notFound, hasError, repoId, actions } = useDeploymentDetail(id);

  return (
    <AppShell>
      {deployment ? (
        <DetailBody deployment={deployment} repoId={repoId} onChanged={actions.refresh} />
      ) : (
        <main style={{ display: "flex", flexDirection: "column", gap: 16, padding: "24px 32px 32px" }}>
          {notFound ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "80px 0" }}>
              <span style={{ fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
                {t("deployments.detail.notFound.title")}
              </span>
              <span style={{ fontSize: font.body, color: colors.textSecondary }}>
                {t("deployments.detail.notFound.body")}
              </span>
              <Link to="/deployments" style={{ fontSize: font.body, color: colors.accent }}>
                {t("deployments.detail.notFound.cta")}
              </Link>
            </div>
          ) : hasError ? (
            <ErrorAlert message={t("deployments.detail.error")} onRetry={actions.retryLoad} />
          ) : (
            isPending && <p style={monoLine}>{t("deployments.detail.loading")}</p>
          )}
        </main>
      )}
    </AppShell>
  );
}
