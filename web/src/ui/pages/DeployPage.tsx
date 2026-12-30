import type { TFunction } from "i18next";
import type { CSSProperties } from "react";
import { useCallback, useRef, useState } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { DownloadUser } from "../../core/api/models";
import { translateErrorKey } from "../../core/i18n/errors";
import { useDeployLifecycle } from "../../core/hooks/useDeployLifecycle";
import { useModelDownload } from "../../core/hooks/useModelDownload";
import { Button } from "../components/Button";
import { DangerConfirmDialog } from "../components/DangerConfirmDialog";
import { ErrorAlert } from "../components/ErrorAlert";
import { AppShell } from "../components/Sidebar";
import { ApplyChangesDialog } from "../components/deploy/ApplyChangesDialog";
import { DeploySummaryPanel } from "../components/deploy/DeploySummaryPanel";
import { ErrorBanner } from "../components/deploy/ErrorBanner";
import { LogPanel } from "../components/deploy/LogPanel";
import { SuccessCard } from "../components/deploy/SuccessCard";
import { DiskInsufficientCard } from "../components/recipes/DiskInsufficientCard";
import { DownloadPanel } from "../components/recipes/DownloadPanel";
import { GatedTokenDialog } from "../components/recipes/GatedTokenDialog";
import { LocalPathForm } from "../components/recipes/LocalPathForm";
import { RedownloadConfirmDialog } from "../components/recipes/RedownloadConfirmDialog";
import { Stepper, type StepDef } from "../components/Stepper";
import { Toast } from "../components/Toast";
import { capsLabel, colors, font, mono, radius, sans } from "../theme";

const sectionLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};
const monoLine: CSSProperties = { fontFamily: mono, fontSize: font.body, color: colors.textSecondary };

const DEPLOY_STEP_ORDER = ["pulling_image", "starting_container", "checking_health"];

function hostFor(t: TFunction, source: string | undefined): string {
  if (source === "modelscope") return "modelscope.cn";
  if (source === "local") return t("deploy.source.localDisk");
  return "huggingface.co";
}

const sourceButtonStyle: CSSProperties = {
  padding: "8px 14px",
  background: "transparent",
  border: `1px solid ${colors.borderStrong}`,
  borderRadius: radius.btn,
  color: colors.textSecondary,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 500,
  cursor: "pointer",
};
const sourceButtonActiveStyle: CSSProperties = {
  ...sourceButtonStyle,
  background: colors.accent,
  color: colors.textOnDark,
  border: "none",
};

export default function DeployPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const recipeId = params.get("recipe") ?? "";
  const variantName = params.get("variant") ?? "";
  const editing = params.get("edit") === "1";
  const logAnchor = useRef<HTMLDivElement>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  const lc = useDeployLifecycle(recipeId, variantName, editing);
  const modelScopeOnly = lc.canUseModelScope && Boolean(lc.recipe?.custom);
  const dl = useModelDownload(recipeId, variantName, lc.canUseModelScope, modelScopeOnly);
  const { recipe, variant, check, deployment, status: deployStatus, logs } = lc;
  const { status, liveEvent, download } = dl;
  const diskProblem =
    download?.status === "completed" &&
    (download.disk_state === "empty" || download.disk_state === "incomplete");

  const manualStart = dl.awaitingStart || (download === null && dl.useLocalPath);
  const formInvalid = Object.keys(lc.fieldErrors).length > 0;
  const tokenError = translateErrorKey(t, dl.tokenErrorKey);
  const namesOf = (users: DownloadUser[]) => users.map((d) => d.served_model_name).join(", ");
  const actionError =
    !lc.actionErrorKey && dl.actionErrorKey === "models.in_use" && dl.actionUsers.length > 0
      ? t("deploy.redownload.inUse", { names: namesOf(dl.actionUsers) })
      : translateErrorKey(t, lc.actionErrorKey ?? dl.actionErrorKey);

  const handleStart = async () => {
    dl.actions.clearActionError();
    await lc.actions.start();
  };

  const handleRetry = async (port?: number, startupTimeoutMinutes?: number) => {
    dl.actions.clearActionError();
    await lc.actions.retry(port, startupTimeoutMinutes);
  };

  const handleApply = async () => {
    dl.actions.clearActionError();
    await lc.actions.applyConfig();
    setApplyOpen(false);
  };

  const handleCancel = async () => {
    if (lc.canCancel) {
      dl.actions.clearActionError();
      await lc.actions.cancel();
      return;
    }
    if (dl.canCancel) {
      lc.actions.clearActionError();
      const cancelled = await dl.actions.cancelDownload();
      if (!cancelled) return;
    }
    navigate("/recipes");
  };

  const handleResume = () => {
    lc.actions.clearActionError();
    return dl.actions.resume();
  };

  const handleRedownload = () => {
    lc.actions.clearActionError();
    return dl.actions.redownload();
  };

  const handleDeleteDownload = async () => {
    const message = t(
      download?.source === "local"
        ? "deploy.deleteDownload.unregistered"
        : "deploy.deleteDownload.deleted",
    );
    if (await dl.actions.deleteDownload()) setToast(message);
  };

  if (!recipeId || !variantName || lc.isPending) {
    return (
      <AppShell>
        <p style={{ ...monoLine, padding: 24 }}>{t("deploy.loading")}</p>
      </AppShell>
    );
  }

  if (lc.hasError) {
    return (
      <AppShell>
        <ErrorAlert errorKey="unknown" onRetry={lc.actions.reload} style={{ margin: 24 }} />
      </AppShell>
    );
  }

  if (lc.isNotFound || !recipe || !variant) {
    return (
      <AppShell>
        <p style={{ margin: 24, fontSize: font.body, color: colors.danger }}>{t("deploy.notFound")}</p>
      </AppShell>
    );
  }

  const formatGb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

  const deployStepStatus = (stepKey: string): "done" | "active" | "pending" => {
    if (!deployment || !deployStatus || deployStatus === "pending") return "pending";
    if (deployStatus === "running") return "done";
    const current = DEPLOY_STEP_ORDER.indexOf(deployStatus);
    const position = DEPLOY_STEP_ORDER.indexOf(stepKey);
    if (current === -1) {
      return "pending";
    }
    if (position < current) return "done";
    if (position === current) return "active";
    return "pending";
  };

  const deployStepSub = (stepKey: string): string => {
    const state = deployStepStatus(stepKey);
    if (stepKey === "pulling_image" && (check || deployment)) {
      return (deployment?.image_tag ?? check?.image_tag ?? "").split("/").pop() ?? "";
    }
    if (state === "active") return t("deploy.steps.inProgress");
    if (state === "done") return t("deploy.steps.done");
    return t("deploy.steps.waiting");
  };

  const steps: StepDef[] = [
    {
      key: "download",
      label: t("deploy.steps.download"),
      sub:
        status === "completed"
          ? formatGb(dl.bytesTotal ?? 0)
          : status
            ? `${formatGb(dl.bytesDone ?? 0)} / ${formatGb(dl.bytesTotal ?? 0)}`
            : t("deploy.steps.waiting"),
      status: status === "completed" ? "done" : "active",
    },
    {
      key: "pull",
      label: t("deploy.steps.pull"),
      sub: deployStepSub("pulling_image"),
      status: deployStepStatus("pulling_image"),
    },
    {
      key: "start",
      label: t("deploy.steps.start"),
      sub: deployStepSub("starting_container"),
      status: deployStepStatus("starting_container"),
    },
    {
      key: "health",
      label: t("deploy.steps.health"),
      sub: deployStepSub("checking_health"),
      status: deployStepStatus("checking_health"),
    },
  ];

  return (
    <AppShell>
      <div style={{ height: "100dvh", display: "flex", flexDirection: "column", minWidth: 0 }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button
            onClick={() => navigate("/recipes")}
            aria-label={t("deploy.back")}
            style={{ background: "transparent", border: "none", cursor: "pointer", display: "flex" }}
          >
            <ArrowLeft size={18} color={colors.textSecondary} />
          </button>
          <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
            {t("deploy.title", { name: recipe.title })}
          </h1>
        </div>
        {deployStatus !== "running" && (
          <Button variant="danger" loadingText={t("common.loading.canceling")} onClick={handleCancel}>
            {t("deploy.cancelDeployment")}
          </Button>
        )}
      </header>
      <main style={{ display: "flex", gap: 24, padding: "24px 32px 32px", flex: 1, minHeight: 0 }}>
        <DeploySummaryPanel
          recipeTitle={recipe.title}
          modelId={variant.model_id}
          host={hostFor(t, download?.source ?? dl.source)}
          sizeLabel={dl.precheckResult ? formatGb(dl.precheckResult.total_bytes) : null}
          check={check}
          engineImages={lc.engineImages}
          args={lc.args}
          overrides={lc.overrides}
          fieldErrors={lc.fieldErrors}
          defaultMaxModelLen={lc.defaultMaxModelLen}
          gpuUtilPlaceholder={lc.defaultGpuMemoryUtilization || "0.9"}
          locked={lc.locked}
          onOverridesChange={lc.actions.setOverrides}
        />
        <div style={{ display: "flex", flexDirection: "column", gap: 20, flex: 1, minWidth: 0, minHeight: 0 }}>
          <Stepper steps={steps} />
          {!deployment && (
            <>
              <ErrorAlert
                errorKey={dl.precheckErrorKey}
                onRetry={manualStart ? undefined : dl.actions.retryStart}
              />
              {dl.precheckResult?.access === "denied" && status !== "completed" && (
                <p style={{ margin: 0, fontSize: font.body, color: colors.warning }}>
                  {t("deploy.download.accessDenied")}
                </p>
              )}
              {dl.useLocalPath ? (
                <LocalPathForm
                  recipeId={recipeId}
                  variantName={variantName}
                  onRegistered={dl.actions.registerLocal}
                />
              ) : download === undefined && dl.precheckErrorKey ? null : (lc.canUseModelScope || dl.awaitingStart) &&
                !download &&
                !dl.precheckResult ? (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                    background: colors.card,
                    border: `1px solid ${colors.border}`,
                    borderRadius: radius.card,
                    padding: 24,
                  }}
                >
                  <span style={sectionLabel}>{t("deploy.source.label")}</span>
                  <div style={{ display: "flex", gap: 10 }}>
                    {!modelScopeOnly && (
                      <button
                        onClick={() => dl.actions.setSource("hf")}
                        style={dl.source === "hf" ? sourceButtonActiveStyle : sourceButtonStyle}
                      >
                        {t("deploy.source.hf")}
                      </button>
                    )}
                    {lc.canUseModelScope && (
                      <button
                        onClick={() => dl.actions.setSource("modelscope")}
                        style={dl.source === "modelscope" ? sourceButtonActiveStyle : sourceButtonStyle}
                      >
                        {t("deploy.source.modelscope")}
                      </button>
                    )}
                  </div>
                  <Button
                    variant="primary"
                    style={{ alignSelf: "flex-start" }}
                    loadingText={t("common.loading.downloading")}
                    onClick={() => dl.actions.beginDownload(dl.source)}
                  >
                    {t("deploy.source.start")}
                  </Button>
                </div>
              ) : dl.precheckResult && !dl.precheckResult.fits ? (
                <DiskInsufficientCard
                  neededGb={dl.precheckResult.total_bytes / 1024 ** 3}
                  freeGb={dl.precheckResult.free_bytes / 1024 ** 3}
                  onChooseAnother={() => navigate("/recipes")}
                />
              ) : liveEvent ? (
                <DownloadPanel
                  event={liveEvent}
                  repoId={download?.repo_id ?? variant.model_id}
                  host={hostFor(t, download?.source)}
                  speedBps={dl.speedBps}
                  etaSeconds={dl.etaSeconds}
                  queuePosition={dl.queuePosition}
                  onCancel={handleCancel}
                />
              ) : dl.precheckErrorKey ? null : (
                <p style={monoLine}>{t("deploy.download.status.pending")}</p>
              )}
              {(status === "canceled" || status === "failed") && (
                <Button
                  variant="ghost"
                  style={{ alignSelf: "flex-start" }}
                  loadingText={t("common.loading.starting")}
                  onClick={handleResume}
                >
                  {t("deploy.resume")}
                </Button>
              )}
              {!download && (
                <button
                  onClick={dl.actions.toggleLocalPath}
                  style={{
                    alignSelf: "flex-start",
                    padding: 0,
                    background: "transparent",
                    border: "none",
                    color: colors.textSecondary,
                    fontSize: font.body,
                    textDecoration: "underline",
                    cursor: "pointer",
                  }}
                >
                  {dl.useLocalPath
                    ? t("deploy.localPath.toggleToDownload")
                    : t("deploy.localPath.toggleToLocal")}
                </button>
              )}
            </>
          )}
          {deployment && deployStatus === "failed" && lc.errorKey && (
            <ErrorBanner
              errorKey={lc.errorKey}
              params={lc.errorParams}
              failureLog={lc.failureLog}
              failedAt={lc.failedAt}
              retryDisabled={lc.locked || formInvalid}
              onRetry={handleRetry}
              onRetryWithTimeout={(minutes) => handleRetry(undefined, minutes)}
              onViewLog={() => logAnchor.current?.scrollIntoView({ behavior: "smooth" })}
            />
          )}
          {deployment && deployStatus === "stopped" && (
            <Button
              variant="ghost"
              style={{ alignSelf: "flex-start" }}
              disabled={lc.locked || formInvalid}
              loadingText={t("common.loading.retrying")}
              onClick={() => handleRetry()}
            >
              {t("deploy.banner.retry")}
            </Button>
          )}
          {editing && deployment &&
            (deployStatus === "running" || deployStatus === "stopped" || deployStatus === "failed") && (
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <Button
                variant="primary"
                disabled={lc.changes.length === 0 || formInvalid}
                onClick={() => setApplyOpen(true)}
              >
                {t("deploy.edit.apply")}
              </Button>
              {lc.changes.length === 0 && <span style={monoLine}>{t("deploy.edit.noChanges")}</span>}
            </div>
          )}
          {deployment && deployStatus === "running" && <SuccessCard deployment={deployment} />}
          {deployment && (
            <div ref={logAnchor} style={{ display: "flex", flex: 1, minHeight: 0 }}>
              <LogPanel logs={logs} status={deployStatus} downloadName={`${deployment.served_model_name}.log`} />
            </div>
          )}
          {!deployment && status === "completed" && (
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              {diskProblem ? (
                <span style={{ fontSize: font.body, color: colors.danger }}>
                  {download?.source === "local"
                    ? t("deploy.download.diskMissingLocal")
                    : t("deploy.download.diskMissing")}
                </span>
              ) : (
                <span style={monoLine}>{t("deploy.modelReady")}</span>
              )}
              <Button
                variant="primary"
                disabled={!check?.ok || diskProblem || formInvalid}
                loadingText={t("common.loading.deploying")}
                onClick={handleStart}
              >
                {t("deploy.startDeployment")}
              </Button>
              {download?.source !== "local" && (
                <Button variant="danger" onClick={dl.actions.openRedownload}>
                  {t("deploy.redownload.button")}
                </Button>
              )}
              <Button variant="danger" onClick={dl.actions.openDelete}>
                {download?.source === "local"
                  ? t("deploy.deleteDownload.unregister")
                  : t("deploy.deleteDownload.button")}
              </Button>
            </div>
          )}
          {actionError && (
            <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{actionError}</p>
          )}
        </div>
      </main>
      </div>
      <GatedTokenDialog
        open={status === "awaiting_token"}
        modelId={variant.model_id}
        submitting={dl.tokenSubmitting}
        errorMessage={tokenError}
        onClose={() => navigate("/recipes")}
        onSubmit={dl.actions.submitToken}
      />
      {deployment && (
        <ApplyChangesDialog
          open={applyOpen}
          modelName={deployment.served_model_name}
          running={deployStatus === "running"}
          changes={lc.changes}
          onConfirm={handleApply}
          onCancel={() => setApplyOpen(false)}
        />
      )}
      <RedownloadConfirmDialog
        open={dl.redownloadOpen}
        modelId={variant.model_id}
        onConfirm={handleRedownload}
        onCancel={dl.actions.closeRedownload}
      />
      <DangerConfirmDialog
        open={dl.deleteOpen}
        eyebrow={t("deploy.deleteDownload.eyebrow")}
        title={t("deploy.deleteDownload.title", { model: variant.model_id })}
        resourceName={variant.model_id}
        nameLabel={t("deploy.deleteDownload.typeName", { name: variant.model_id })}
        nameAriaLabel={t("deploy.deleteDownload.typeNameAria")}
        confirmLabel={
          download?.source === "local"
            ? t("deploy.deleteDownload.unregister")
            : t("deploy.deleteDownload.confirm")
        }
        cancelLabel={t("deploy.deleteDownload.cancel")}
        busyLabel={t("common.loading.deleting")}
        error={
          dl.deleteErrorKey === "models.in_use"
            ? t("deploy.deleteDownload.inUse", { names: namesOf(dl.deleteUsers) })
            : translateErrorKey(t, dl.deleteErrorKey)
        }
        onConfirm={handleDeleteDownload}
        onCancel={dl.actions.closeDelete}
      >
        <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
          {download?.source === "local"
            ? t("deploy.deleteDownload.bodyLocal", { path: download.repo_id })
            : t("deploy.deleteDownload.body", { size: formatGb(download?.bytes_total ?? 0) })}
        </span>
      </DangerConfirmDialog>
      <Toast message={toast} onDismiss={dismissToast} />
    </AppShell>
  );
}
