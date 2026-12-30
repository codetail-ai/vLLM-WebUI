import { useTranslation } from "react-i18next";
import type { DeploymentOut } from "../../../core/api/deployments";
import type { ServicesMetrics } from "../../../core/api/metrics";
import { formatMs, formatNumber } from "../../lib/formatMetric";
import { colors, font, mono, radius, sans } from "../../theme";

const ROWS = [
  { status: "running", dot: colors.success },
  { status: "stopped", dot: colors.textSecondary },
  { status: "failed", dot: colors.danger },
] as const;

export function ServicesSummaryCard({
  deployments,
  summary = null,
}: {
  deployments: DeploymentOut[];
  summary?: ServicesMetrics["summary"] | null;
}) {
  const { t } = useTranslation();
  const count = (status: string) => deployments.filter((d) => d.status === status).length;
  return (
    <div
      style={{
        width: 240,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        gap: 12,
        boxSizing: "border-box",
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 20,
      }}
    >
      <span
        style={{
          fontFamily: sans,
          fontSize: font.caps,
          fontWeight: 600,
          letterSpacing: "0.5px",
          color: colors.textSecondary,
        }}
      >
        {t("dashboard.summary.label")}
      </span>
      {ROWS.map(({ status, dot }) => (
        <span key={status} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ width: 7, height: 7, borderRadius: 999, background: dot }} />
          <span style={{ fontFamily: sans, fontSize: font.body, color: colors.textPrimary }}>
            {t(`dashboard.summary.${status}`, { n: count(status) })}
          </span>
        </span>
      ))}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          paddingTop: 12,
          borderTop: `1px solid ${colors.border}`,
        }}
      >
        {[
          ["dashboard.summary.totalTps", formatNumber(summary?.output_tps ?? null)],
          ["dashboard.summary.avgTtft", formatMs(summary?.ttft_avg_ms ?? null)],
        ].map(([key, value]) => (
          <span key={key} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary }}>{t(key)}</span>
            <span style={{ fontFamily: mono, fontSize: font.body, color: colors.textPrimary }}>{value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
