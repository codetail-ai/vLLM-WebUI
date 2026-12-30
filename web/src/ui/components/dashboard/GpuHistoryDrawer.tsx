import { useTranslation } from "react-i18next";
import { shortGpuName, type GpuInfo } from "../../../core/api/hardware";
import { useGpuHistory } from "../../../core/hooks/useMetricsHistory";
import { colors } from "../../theme";
import { formatNumber, formatPct } from "../../lib/formatMetric";
import { LineChart } from "../charts/LineChart";
import { MetricsDrawer } from "../charts/MetricsDrawer";

const toGb = (values: (number | null)[]) => values.map((v) => (v === null ? null : v / 1024));

export function GpuHistoryDrawer({ gpu, onClose }: { gpu: GpuInfo | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { range, data, isPending, isError, actions } = useGpuHistory(gpu?.index ?? null);
  const ts = data?.timestamps ?? [];
  const s = data?.series;
  const empty = t("metrics.noData");

  return (
    <MetricsDrawer
      open={gpu !== null}
      title={gpu ? t("dashboard.gpu.name", { index: gpu.index, name: shortGpuName(gpu.name) }) : ""}
      subtitle={gpu?.uuid ?? undefined}
      range={range}
      onSelectRange={actions.selectRange}
      isPending={isPending}
      isError={isError}
      onClose={onClose}
    >
      {s && gpu && (
        <>
          <LineChart
            title={t("dashboard.gpu.utilization")} timestamps={ts} emptyText={empty}
            format={formatPct} yMax={100}
            lines={[{ label: "GPU", color: colors.warn, values: s.utilization_pct }]}
          />
          <LineChart
            title={t("dashboard.gpu.vram")} timestamps={ts} emptyText={empty}
            format={(v) => `${v.toFixed(1)} GB`} yMax={gpu.vram_total_mb / 1024}
            lines={[{ label: t("metrics.gpu.used"), color: colors.accent, values: toGb(s.vram_used_mb) }]}
          />
          <LineChart
            title={t("metrics.gpu.temperature")} timestamps={ts} emptyText={empty}
            format={(v) => `${Math.round(v)}°C`}
            lines={[{ label: "GPU", color: colors.warn, values: s.temperature_c }]}
          />
          <LineChart
            title={t("metrics.gpu.power")} timestamps={ts} emptyText={empty}
            format={(v) => `${formatNumber(v, 0)} W`} yMax={gpu.power_limit_w ?? undefined}
            lines={[{ label: "GPU", color: colors.accent, values: s.power_w }]}
          />
        </>
      )}
    </MetricsDrawer>
  );
}
