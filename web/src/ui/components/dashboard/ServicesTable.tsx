import { TerminalWindow } from "@phosphor-icons/react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { DeploymentOut } from "../../../core/api/deployments";
import type { ServiceMetrics } from "../../../core/api/metrics";
import type { RecipeListItem } from "../../../core/api/recipes";
import { resolveErrorMessageKeys } from "../../../core/lib/errorKeys";
import { formatPort } from "../../../core/lib/port";
import { StatusBadge } from "../StatusBadge";
import { colors, font, mono, radius, sans } from "../../theme";
import { formatMs, formatNumber, formatPct, NO_VALUE } from "../../lib/formatMetric";
import { formatUptime } from "../../lib/formatUptime";

const COLS = {
  status: 110, gpu: 70, vram: 104, tps: 64, ttft: 80, queue: 64, kv: 56, port: 64, uptime: 72,
  actions: 72,
};
const NAME_MIN = 150;
const GAP = 16;
const PAD_X = 20;
const TABLE_MIN =
  NAME_MIN + Object.values(COLS).reduce((a, b) => a + b, 0) + GAP * Object.keys(COLS).length + PAD_X * 2;

const headText: CSSProperties = {
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 600,
  letterSpacing: "0.3px",
  color: colors.textSecondary,
};

const cellText: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textPrimary };
const dimText: CSSProperties = { ...cellText, color: colors.textSecondary };

const iconButton: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 32,
  height: 32,
  borderRadius: radius.btn,
  color: colors.textSecondary,
};

export function ServicesTable({
  deployments,
  recipes,
  metrics = {},
}: {
  deployments: DeploymentOut[];
  recipes: RecipeListItem[];
  metrics?: Record<string, ServiceMetrics>;
}) {
  const { t } = useTranslation();
  const recipeFor = (id: string) => recipes.find((r) => r.id === id);

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <span style={{ fontFamily: sans, fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}>
        {t("dashboard.section")}
      </span>
      <div
        style={{
          border: `1px solid ${colors.border}`,
          borderRadius: radius.card,
          overflowX: "auto",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", minWidth: TABLE_MIN }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: GAP,
              padding: `10px ${PAD_X}px`,
              background: colors.bgSidebar,
              borderBottom: `1px solid ${colors.border}`,
            }}
          >
            <span style={{ ...headText, flex: 1, minWidth: NAME_MIN }}>{t("dashboard.table.service")}</span>
            <span style={{ ...headText, width: COLS.status }}>{t("dashboard.table.status")}</span>
            <span style={{ ...headText, width: COLS.gpu }}>{t("dashboard.table.gpu")}</span>
            <span style={{ ...headText, width: COLS.vram }} title={t("dashboard.table.vramHint")}>
              {t("dashboard.table.vram")}
            </span>
            <span style={{ ...headText, width: COLS.tps }}>{t("dashboard.table.tps")}</span>
            <span style={{ ...headText, width: COLS.ttft }}>{t("dashboard.table.ttft")}</span>
            <span style={{ ...headText, width: COLS.queue }}>{t("dashboard.table.queue")}</span>
            <span style={{ ...headText, width: COLS.kv }}>{t("dashboard.table.kv")}</span>
            <span style={{ ...headText, width: COLS.port }}>{t("dashboard.table.port")}</span>
            <span style={{ ...headText, width: COLS.uptime }}>{t("dashboard.table.uptime")}</span>
            <span style={{ width: COLS.actions }} />
          </div>
          {deployments.map((d, i) => {
            const recipe = recipeFor(d.recipe_id);
            const variant = recipe?.variants.find((v) => v.name === d.variant_name);
            const failed = d.status === "failed";
            const running = d.status === "running";
            const showsGpu = (running || failed) && d.gpu_indices.length > 0;
            const isLast = i === deployments.length - 1;
            const m = running ? metrics[d.id] : undefined;
            const vramUsed = m?.vram_used_gb ?? null;
            const vramAllocated = m?.vram_allocated_gb ?? null;
            const metric = (value: string) => (
              <span style={value === NO_VALUE ? dimText : cellText}>{value}</span>
            );
            return (
              <div
                key={d.id}
                data-testid="service-row"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: GAP,
                  padding: `12px ${PAD_X}px`,
                  borderBottom: isLast ? "none" : `1px solid ${colors.border}`,
                  background: failed ? colors.dangerBg : "transparent",
                }}
              >
                <div style={{ flex: 1, minWidth: NAME_MIN, overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontFamily: mono, fontSize: font.body, fontWeight: 500, color: colors.textPrimary }}>
                    {d.served_model_name}
                  </span>
                  <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                    {variant?.model_id ?? d.recipe_id}
                  </span>
                  {failed && d.error_key && (
                    <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.danger }}>
                      {t(resolveErrorMessageKeys(d.error_key, d.error_params).headlineKey, d.error_params ?? {})}
                    </span>
                  )}
                </div>
                <span style={{ width: COLS.status, display: "flex" }}>
                  <StatusBadge status={d.status} />
                </span>
                <span style={{ width: COLS.gpu, ...(showsGpu ? cellText : dimText) }}>
                  {showsGpu ? t("dashboard.table.gpuValue", { indices: d.gpu_indices.join("+") }) : "-"}
                </span>
                <span style={{ width: COLS.vram, ...(running ? {} : dimText) }}>
                  {running
                    ? metric(
                        vramUsed === null && vramAllocated === null
                          ? NO_VALUE
                          : t("dashboard.table.vramValue", {
                              used: vramUsed ?? NO_VALUE,
                              allocated: vramAllocated ?? NO_VALUE,
                            }),
                      )
                    : "-"}
                </span>
                <span style={{ width: COLS.tps }}>{metric(formatNumber(m?.output_tps ?? null))}</span>
                <span style={{ width: COLS.ttft }}>{metric(formatMs(m?.ttft_p95_ms ?? null))}</span>
                <span style={{ width: COLS.queue }}>
                  {metric(
                    m && m.waiting !== null && m.running !== null
                      ? t("dashboard.table.queueValue", { waiting: m.waiting, running: m.running })
                      : NO_VALUE,
                  )}
                </span>
                <span style={{ width: COLS.kv }}>{metric(formatPct(m?.kv_cache_pct ?? null))}</span>
                <span style={{ width: COLS.port, ...cellText }}>
                  {t("dashboard.table.portValue", { port: formatPort(d.port) })}
                </span>
                <span
                  style={{
                    width: COLS.uptime,
                    ...(running && d.started_at ? cellText : dimText),
                  }}
                >
                  {running && d.started_at ? formatUptime(d.started_at, Date.now(), 2) : "-"}
                </span>
                <span style={{ width: COLS.actions, display: "flex", justifyContent: "flex-end" }}>
                  <Link to="/deployments" aria-label={t("dashboard.table.open")} style={iconButton}>
                    <TerminalWindow size={16} />
                  </Link>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
