import { CheckCircle } from "@phosphor-icons/react";
import { useEffect, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  BENCHMARK_ACTIVE_STATUSES,
  type BenchmarkCell,
  type BenchmarkRunDetail,
} from "../../../core/api/benchmarks";
import { Button } from "../Button";
import { Spinner } from "../Spinner";
import { BarChart } from "../charts/BarChart";
import { formatMs, formatNumber, formatPct } from "../../lib/formatMetric";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";
import { BenchmarkStatusBadge } from "./BenchmarkStatusBadge";

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 20,
  padding: 24,
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.card,
};

const th: CSSProperties = {
  padding: "8px 12px",
  textAlign: "right",
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
  borderBottom: `1px solid ${colors.border}`,
  whiteSpace: "nowrap",
};

const td: CSSProperties = {
  padding: "8px 12px",
  textAlign: "right",
  fontFamily: mono,
  fontSize: font.caps,
  color: colors.textPrimary,
  borderBottom: `1px solid ${colors.border}`,
  whiteSpace: "nowrap",
};

function successRate(cells: BenchmarkCell[]): number | null {
  const total = cells.reduce((n, c) => n + c.completed + c.errored, 0);
  return total === 0 ? null : (cells.reduce((n, c) => n + c.completed, 0) / total) * 100;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function Progress({ run, onCancel }: { run: BenchmarkRunDetail; onCancel: () => Promise<void> }) {
  const { t } = useTranslation();
  const now = useNow(true);
  const progress = run.progress;
  const done = new Map((progress?.done ?? []).map((c) => [c.concurrency, c]));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {run.concurrency_levels.map((level) => {
          const cell = done.get(level);
          const current = !cell && progress?.current_concurrency === level;
          const startedAt = progress?.level_started_at ? Date.parse(progress.level_started_at) : now;
          const elapsed = Math.min(
            run.seconds_per_level,
            Math.max(0, Math.round((now - startedAt) / 1000)),
          );
          return (
            <li
              key={level}
              style={{ display: "flex", alignItems: "center", gap: 10, fontSize: font.body, color: colors.textPrimary }}
            >
              <span style={{ display: "inline-flex", width: 16, justifyContent: "center", color: colors.success }}>
                {cell ? <CheckCircle size={16} weight="fill" /> : current ? <Spinner /> : null}
              </span>
              <span style={{ minWidth: 140 }}>{t("benchmarks.progress.level", { concurrency: level })}</span>
              <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                {cell
                  ? t("benchmarks.progress.done", { tps: formatNumber(cell.output_tps) })
                  : current
                    ? t("benchmarks.progress.running", { elapsed, seconds: run.seconds_per_level })
                    : t("benchmarks.progress.pending")}
              </span>
            </li>
          );
        })}
      </ol>
      <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
        {t("benchmarks.progress.noReport")}
      </span>
      <div>
        <Button variant="danger" onClick={onCancel}>
          {t("benchmarks.progress.cancel")}
        </Button>
      </div>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 160 }}>
      <span style={{ fontFamily: sans, ...capsLabel, color: colors.textSecondary }}>{label}</span>
      <span style={{ fontFamily: mono, fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
        {value}
      </span>
    </div>
  );
}

function Report({ cells }: { cells: BenchmarkCell[] }) {
  const { t } = useTranslation();
  const first = cells[0];
  const label = (c: BenchmarkCell) => `c=${c.concurrency}`;
  const tps = (v: number) => formatNumber(v);
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
        <Kpi
          label={t("benchmarks.report.kpi.throughput")}
          value={`${formatNumber(Math.max(...cells.map((c) => c.output_tps)))} tok/s`}
        />
        <Kpi label={t("benchmarks.report.kpi.ttft")} value={formatMs(first.ttft_p50_ms)} />
        <Kpi label={t("benchmarks.report.kpi.itl")} value={formatMs(first.itl_p50_ms)} />
        <Kpi label={t("benchmarks.report.kpi.success")} value={formatPct(successRate(cells))} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 24 }}>
        <BarChart
          title={t("benchmarks.report.chart.throughput")}
          bars={cells.map((c) => ({ label: label(c), value: c.output_tps }))}
          format={tps}
        />
        <BarChart
          title={t("benchmarks.report.chart.ttft")}
          bars={cells.map((c) => ({ label: label(c), value: c.ttft_p95_ms }))}
          format={formatMs}
        />
        <BarChart
          title={t("benchmarks.report.chart.itl")}
          bars={cells.map((c) => ({ label: label(c), value: c.itl_p95_ms }))}
          format={formatMs}
        />
        <BarChart
          title={t("benchmarks.report.chart.success")}
          bars={cells.map((c) => ({ label: label(c), value: (1 - c.error_rate) * 100 }))}
          format={formatPct}
          yMax={100}
        />
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              {(["concurrency", "requests", "success", "outputTps", "rps", "ttft", "itl", "latency"] as const).map(
                (key) => (
                  <th key={key} style={th}>
                    {t(`benchmarks.report.table.${key}`)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {cells.map((c) => (
              <tr key={c.concurrency}>
                <td style={td}>{c.concurrency}</td>
                <td style={td}>{c.completed + c.errored}</td>
                <td style={td}>{formatPct((1 - c.error_rate) * 100)}</td>
                <td style={td}>{formatNumber(c.output_tps)}</td>
                <td style={td}>{formatNumber(c.rps, 2)}</td>
                <td style={td}>{`${formatMs(c.ttft_p50_ms)} / ${formatMs(c.ttft_p95_ms)}`}</td>
                <td style={td}>{`${formatMs(c.itl_p50_ms)} / ${formatMs(c.itl_p95_ms)}`}</td>
                <td style={td}>{`${formatMs(c.latency_p50_ms)} / ${formatMs(c.latency_p95_ms)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function RunReport({
  run,
  onCancel,
}: {
  run: BenchmarkRunDetail;
  onCancel: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const env = run.environment;
  const gpu = env.gpus?.map((g) => g.name).join(", ") || "—";
  return (
    <section style={card} aria-label={t("benchmarks.title")}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}>
            {run.served_model_name} · {t(`benchmarks.scenario.${run.scenario}.title`)}
          </span>
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
            {t("benchmarks.scenario.lengths", { prompt: run.prompt_tokens, output: run.output_tokens })}
            {" · "}
            {t("benchmarks.report.environment", {
              gpu, image: env.image_tag ?? "—", version: env.guidellm_version ?? "—",
            })}
          </span>
        </div>
        <BenchmarkStatusBadge status={run.status} />
      </div>
      {BENCHMARK_ACTIVE_STATUSES.includes(run.status) ? (
        <Progress run={run} onCancel={onCancel} />
      ) : run.status === "completed" && run.cells.length > 0 ? (
        <Report cells={run.cells} />
      ) : (
        <div
          role="alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
            padding: 16,
            borderRadius: radius.btn,
            background: run.status === "canceled" ? colors.cardAlt : colors.dangerBg,
            color: run.status === "canceled" ? colors.textPrimary : colors.danger,
          }}
        >
          <span style={{ fontSize: font.body, fontWeight: 600 }}>{t("benchmarks.stopped")}</span>
          {run.abort_reason && (
            <span style={{ fontSize: font.body }}>{t(`benchmarks.abort.${run.abort_reason}`)}</span>
          )}
          {run.abort_detail && (
            <span style={{ fontFamily: mono, fontSize: font.caps, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {run.abort_detail}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
