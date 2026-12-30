import { useTranslation } from "react-i18next";
import type { DeploymentOut } from "../../../core/api/deployments";
import type { DeploymentSeriesKey, MetricSeries } from "../../../core/api/metrics";
import { useDeploymentMetrics } from "../../../core/hooks/useMetricsHistory";
import { colors, font, mono } from "../../theme";
import { formatMs, formatNumber, formatPct } from "../../lib/formatMetric";
import { LineChart } from "../charts/LineChart";
import { MetricsDrawer, MetricsRangeToggle } from "../charts/MetricsDrawer";

function DeploymentMetricsCharts({ data }: { data: MetricSeries<DeploymentSeriesKey> }) {
  const { t } = useTranslation();
  const ts = data.timestamps;
  const s = data.series;
  const empty = t("metrics.noData");

  return (
    <>
      <LineChart
        title={t("metrics.deployment.throughput")} timestamps={ts} emptyText={empty}
        format={(v) => formatNumber(v)}
        lines={[
          { label: t("metrics.deployment.output"), color: colors.accent, values: s.output_tps },
          { label: t("metrics.deployment.input"), color: colors.warn, values: s.input_tps },
        ]}
      />
      <LineChart
        title={t("metrics.deployment.ttft")} timestamps={ts} emptyText={empty} format={formatMs}
        lines={[
          { label: "p50", color: colors.accent, values: s.ttft_p50_ms },
          { label: "p95", color: colors.warn, values: s.ttft_p95_ms },
        ]}
      />
      <LineChart
        title={t("metrics.deployment.e2e")} timestamps={ts} emptyText={empty} format={formatMs}
        lines={[
          { label: "p50", color: colors.accent, values: s.e2e_p50_ms },
          { label: "p95", color: colors.warn, values: s.e2e_p95_ms },
        ]}
      />
      <LineChart
        title={t("metrics.deployment.requests")} timestamps={ts} emptyText={empty}
        format={(v) => formatNumber(v, 0)}
        lines={[
          { label: t("metrics.deployment.running"), color: colors.accent, values: s.running },
          { label: t("metrics.deployment.waiting"), color: colors.warn, values: s.waiting },
        ]}
      />
      <LineChart
        title={t("metrics.deployment.kvCache")} timestamps={ts} emptyText={empty}
        format={formatPct} yMax={100}
        lines={[{ label: "KV", color: colors.accent, values: s.kv_cache_pct }]}
      />
    </>
  );
}

export function DeploymentMetricsDrawer({
  deployment,
  onClose,
}: {
  deployment: DeploymentOut | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { range, data, isPending, isError, actions } = useDeploymentMetrics(deployment?.id ?? null);

  return (
    <MetricsDrawer
      open={deployment !== null}
      title={deployment?.served_model_name ?? ""}
      subtitle={t("metrics.deployment.subtitle")}
      range={range}
      onSelectRange={actions.selectRange}
      isPending={isPending}
      isError={isError}
      onClose={onClose}
    >
      {data && <DeploymentMetricsCharts data={data} />}
    </MetricsDrawer>
  );
}

export function DeploymentMetricsPanel({ deploymentId }: { deploymentId: string }) {
  const { t } = useTranslation();
  const { range, data, isPending, isError, actions } = useDeploymentMetrics(deploymentId);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
        <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
          {t("metrics.retentionNote")}
        </span>
        <MetricsRangeToggle range={range} onSelectRange={actions.selectRange} />
      </div>
      {isPending ? (
        <p style={{ margin: 0, fontFamily: mono, fontSize: font.body, color: colors.textSecondary }}>
          {t("metrics.loading")}
        </p>
      ) : isError ? (
        <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{t("metrics.error")}</p>
      ) : (
        data && <DeploymentMetricsCharts data={data} />
      )}
    </div>
  );
}
