import { Gauge } from "@phosphor-icons/react";
import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useDashboard } from "../../core/hooks/useDashboard";
import { EmptyState } from "../components/EmptyState";
import { ErrorAlert } from "../components/ErrorAlert";
import { AppShell } from "../components/Sidebar";
import { AttentionStrip } from "../components/dashboard/AttentionStrip";
import { GpuHistoryDrawer } from "../components/dashboard/GpuHistoryDrawer";
import { GpuMetricCard } from "../components/dashboard/GpuMetricCard";
import { ServicesSummaryCard } from "../components/dashboard/ServicesSummaryCard";
import { ServicesTable } from "../components/dashboard/ServicesTable";
import { NoGpuGuide } from "../components/recipes/NoGpuGuide";
import { colors, font, mono, radius, sans } from "../theme";

const monoLine: CSSProperties = { fontFamily: mono, fontSize: font.body, color: colors.textSecondary };

const primaryButton: CSSProperties = {
  padding: "9px 16px",
  background: colors.accent,
  border: "none",
  borderRadius: radius.btn,
  color: colors.textOnDark,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 500,
  cursor: "pointer",
  boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
};

export default function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    hardware, rows, recipes, serviceMetrics, metricsSummary, attention,
    isPending, isError, actions,
  } = useDashboard();
  const [historyGpu, setHistoryGpu] = useState<number | null>(null);
  const runningOn = (index: number) =>
    rows
      .filter((d) => d.status === "running" && d.gpu_indices.includes(index))
      .map((d) => d.served_model_name);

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
            {t("dashboard.title")}
          </h1>
          <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
            {t("dashboard.subtitle")}
          </span>
        </div>
        <button onClick={() => navigate("/recipes")} style={primaryButton}>
          {t("dashboard.newDeployment")}
        </button>
      </header>
      <main
        style={{ display: "flex", flexDirection: "column", gap: 24, padding: "24px 32px 32px" }}
      >
        <AttentionStrip items={attention} />
        {hardware?.status === "no_gpu" ? (
          <NoGpuGuide errorKey={hardware.error_key} />
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
            {(hardware?.gpus ?? []).map((gpu) => (
              <GpuMetricCard
                key={gpu.index}
                gpu={gpu}
                deployments={runningOn(gpu.index)}
                onOpen={() => setHistoryGpu(gpu.index)}
              />
            ))}
            <ServicesSummaryCard deployments={rows} summary={metricsSummary} />
          </div>
        )}
        {isPending ? (
          <p style={monoLine}>{t("dashboard.loading")}</p>
        ) : isError ? (
          <ErrorAlert message={t("dashboard.error")} onRetry={actions.retryLoad} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Gauge}
            title={t("dashboard.empty.title")}
            body={t("dashboard.empty.body")}
            action={{ label: t("dashboard.empty.cta"), onClick: () => navigate("/recipes") }}
          />
        ) : (
          <ServicesTable deployments={rows} recipes={recipes} metrics={serviceMetrics} />
        )}
      </main>
      <GpuHistoryDrawer
        gpu={hardware?.gpus.find((g) => g.index === historyGpu) ?? null}
        onClose={() => setHistoryGpu(null)}
      />
    </AppShell>
  );
}
