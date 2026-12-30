import { useId, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { shortGpuName, type GpuInfo } from "../../../core/api/hardware";
import { NO_VALUE } from "../../lib/formatMetric";
import { colors, font, mono, radius, sans } from "../../theme";

const labelStyle: CSSProperties = { fontFamily: sans, fontSize: font.caps, color: colors.textSecondary };

const valueStyle: CSSProperties = {
  fontFamily: mono,
  fontSize: font.body,
  fontWeight: 500,
  color: colors.textPrimary,
};

function MeterBar({ pct, fill }: { pct: number; fill: string }) {
  const clamped = Math.min(100, Math.max(0, pct));
  return (
    <div style={{ height: 6, borderRadius: 999, background: colors.bgHover }}>
      <div
        role="presentation"
        style={{ height: 6, borderRadius: 999, background: fill, width: `${clamped}%` }}
      />
    </div>
  );
}

function powerText(gpu: GpuInfo): string {
  if (gpu.power_w === null) return NO_VALUE;
  const used = Math.round(gpu.power_w);
  return gpu.power_limit_w === null ? `${used} W` : `${used} / ${Math.round(gpu.power_limit_w)} W`;
}

export function GpuMetricCard({
  gpu,
  deployments,
  onOpen,
}: {
  gpu: GpuInfo;
  deployments: string[];
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const valuesId = useId();
  const vramPct = gpu.vram_total_mb > 0 ? (gpu.vram_used_mb / gpu.vram_total_mb) * 100 : 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("dashboard.gpu.openHistory", { index: gpu.index })}
      aria-describedby={valuesId}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
        flex: 1,
        minWidth: 300,
        boxSizing: "border-box",
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 20,
        textAlign: "left",
        font: "inherit",
        cursor: "pointer",
      }}
    >
      <div id={valuesId} style={{ display: "contents" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontFamily: mono, fontSize: font.body, color: colors.textPrimary }}>
            {t("dashboard.gpu.name", { index: gpu.index, name: shortGpuName(gpu.name) })}
          </span>
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
            {t("dashboard.gpu.temp", { c: gpu.temperature_c })}
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={labelStyle}>{t("dashboard.gpu.utilization")}</span>
            <span style={valueStyle}>
              {t("dashboard.gpu.utilizationValue", { pct: gpu.utilization_pct })}
            </span>
          </div>
          <MeterBar pct={gpu.utilization_pct} fill={colors.warn} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={labelStyle}>{t("dashboard.gpu.vram")}</span>
            <span style={valueStyle}>
              {t("dashboard.gpu.vramValue", {
                used: (gpu.vram_used_mb / 1024).toFixed(1),
                total: (gpu.vram_total_mb / 1024).toFixed(1),
              })}
            </span>
          </div>
          <MeterBar pct={vramPct} fill={colors.accent} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <span style={labelStyle}>{t("dashboard.gpu.power")}</span>
          <span style={valueStyle}>{powerText(gpu)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span style={labelStyle}>{t("dashboard.gpu.deployments")}</span>
          <span style={{ ...valueStyle, fontWeight: 400, textAlign: "right", overflowWrap: "anywhere" }}>
            {deployments.length > 0 ? deployments.join(", ") : NO_VALUE}
          </span>
        </div>
      </div>
    </button>
  );
}
