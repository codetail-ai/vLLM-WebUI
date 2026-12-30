import { ChartBar } from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useBenchmarks } from "../../core/hooks/useBenchmarks";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { ErrorAlert } from "../components/ErrorAlert";
import { Modal } from "../components/Modal";
import { AppShell } from "../components/Sidebar";
import { Toast } from "../components/Toast";
import { HistoryList } from "../components/benchmarks/HistoryList";
import { RunReport } from "../components/benchmarks/RunReport";
import { ScenarioCards } from "../components/benchmarks/ScenarioCards";
import { capsLabel, colors, font, mono, radius, sans } from "../theme";

const LEVELS = [1, 2, 4, 8, 16];
const SECONDS_PER_LEVEL = 60;
const MINUTES = Math.ceil((LEVELS.length * SECONDS_PER_LEVEL) / 60);

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 16,
  padding: 24,
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.card,
};

const label: CSSProperties = { fontFamily: sans, ...capsLabel, color: colors.textSecondary };

export default function BenchmarksPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    deployments, deploymentId, scenario, runs, activeRun, selectedRunId, selectedRun,
    confirmingStart, confirmingDeleteId, errorKey, isPending, isError, actions,
  } = useBenchmarks();
  const target = deployments.find((d) => d.id === deploymentId) ?? null;
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const submit = async () => {
    if (await actions.submit()) setToast(t("benchmarks.new.started"));
  };

  return (
    <AppShell>
      <header
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 2,
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
          {t("benchmarks.title")}
        </h1>
        <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
          {t("benchmarks.subtitle")}
        </span>
      </header>
      <main style={{ display: "flex", flexDirection: "column", gap: 24, padding: "24px 32px 32px" }}>
        {isPending ? (
          <p style={{ fontFamily: mono, fontSize: font.body, color: colors.textSecondary }}>
            {t("benchmarks.loading")}
          </p>
        ) : isError ? (
          <ErrorAlert message={t("benchmarks.error")} onRetry={actions.retryLoad} />
        ) : (
          <>
            {deployments.length === 0 ? (
              <EmptyState
                icon={ChartBar}
                title={t("benchmarks.empty.title")}
                body={t("benchmarks.empty.body")}
                action={{ label: t("benchmarks.empty.cta"), onClick: () => navigate("/deployments") }}
              />
            ) : (
              <section style={card}>
                <h2 style={{ margin: 0, fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}>
                  {t("benchmarks.new.title")}
                </h2>
                <label style={{ display: "flex", flexDirection: "column", gap: 6, alignSelf: "flex-start" }}>
                  <span style={label}>{t("benchmarks.new.deploymentLabel")}</span>
                  <select
                    value={deploymentId ?? ""}
                    onChange={(e) => actions.selectDeployment(e.target.value)}
                    disabled={activeRun !== null}
                    style={{
                      padding: "8px 12px",
                      minWidth: 260,
                      background: colors.card,
                      border: `1px solid ${colors.border}`,
                      borderRadius: radius.btn,
                      fontFamily: mono,
                      fontSize: font.caps,
                      color: colors.textPrimary,
                    }}
                  >
                    {deployments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.served_model_name}
                      </option>
                    ))}
                  </select>
                </label>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={label}>{t("benchmarks.new.scenarioLabel")}</span>
                  <ScenarioCards
                    value={scenario}
                    onChange={actions.selectScenario}
                    disabled={activeRun !== null}
                  />
                </div>
                <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                  {t("benchmarks.new.sweep", {
                    levels: LEVELS.join("→"), seconds: SECONDS_PER_LEVEL, minutes: MINUTES,
                  })}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                  <Button
                    variant="primary"
                    disabled={activeRun !== null || deploymentId === null}
                    onClick={actions.openStart}
                  >
                    {t("benchmarks.new.start")}
                  </Button>
                  {activeRun !== null && (
                    <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
                      {t("benchmarks.new.busy")}
                    </span>
                  )}
                </div>
              </section>
            )}
            <ErrorAlert errorKey={errorKey} />
            {selectedRun && <RunReport run={selectedRun} onCancel={actions.cancel} />}
            <HistoryList
              runs={runs}
              selectedId={selectedRunId}
              onSelect={actions.selectRun}
              onDelete={actions.openDelete}
            />
          </>
        )}
      </main>
      <Modal open={confirmingStart} onClose={actions.closeStart} title={t("benchmarks.confirm.eyebrow")} width={480}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 6, height: 6, borderRadius: 999, background: colors.warning }} />
            <span style={{ ...label, color: colors.warning }}>{t("benchmarks.confirm.eyebrow")}</span>
          </span>
          <span style={{ fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
            {t("benchmarks.confirm.title", { model: target?.served_model_name ?? "" })}
          </span>
          <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
            {t("benchmarks.confirm.body", { minutes: MINUTES })}
          </span>
          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={actions.closeStart}>
              {t("benchmarks.confirm.cancel")}
            </Button>
            <Button variant="primary" onClick={submit}>
              {t("benchmarks.confirm.confirm")}
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={confirmingDeleteId !== null}
        onClose={actions.closeDelete}
        title={t("benchmarks.delete.eyebrow")}
        width={460}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
          <span style={{ ...label, color: colors.danger }}>{t("benchmarks.delete.eyebrow")}</span>
          <span style={{ fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
            {t("benchmarks.delete.title")}
          </span>
          <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
            {t("benchmarks.delete.body")}
          </span>
          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={actions.closeDelete}>
              {t("benchmarks.delete.cancel")}
            </Button>
            <Button variant="dangerSolid" onClick={actions.confirmDelete}>
              {t("benchmarks.delete.confirm")}
            </Button>
          </div>
        </div>
      </Modal>
      <Toast message={toast} onDismiss={dismissToast} />
    </AppShell>
  );
}
