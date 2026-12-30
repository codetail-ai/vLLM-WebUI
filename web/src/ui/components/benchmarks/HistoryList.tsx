import { useTranslation } from "react-i18next";
import {
  BENCHMARK_ACTIVE_STATUSES,
  type BenchmarkRun,
} from "../../../core/api/benchmarks";
import { Button } from "../Button";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";
import { BenchmarkStatusBadge } from "./BenchmarkStatusBadge";

function when(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function HistoryList({
  runs,
  selectedId,
  onSelect,
  onDelete,
}: {
  runs: BenchmarkRun[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 style={{ margin: 0, fontFamily: sans, ...capsLabel, color: colors.textSecondary }}>
        {t("benchmarks.history.title")}
      </h2>
      {runs.length === 0 ? (
        <span style={{ fontSize: font.body, color: colors.textSecondary }}>
          {t("benchmarks.history.empty")}
        </span>
      ) : (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            background: colors.card,
            border: `1px solid ${colors.border}`,
            borderRadius: radius.card,
          }}
        >
          {runs.map((run, i) => {
            const selected = run.id === selectedId;
            return (
              <li
                key={run.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  padding: "10px 16px",
                  borderTop: i === 0 ? "none" : `1px solid ${colors.border}`,
                  background: selected ? colors.cardAlt : "transparent",
                }}
              >
                <button
                  type="button"
                  aria-current={selected}
                  onClick={() => onSelect(run.id)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 16,
                    padding: 0,
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: sans,
                    fontSize: font.body,
                    color: colors.textPrimary,
                  }}
                >
                  <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                    {when(run.created_at)}
                  </span>
                  <span style={{ fontWeight: selected ? 600 : 400 }}>{run.served_model_name}</span>
                  <span style={{ color: colors.textSecondary }}>
                    {t(`benchmarks.scenario.${run.scenario}.title`)}
                  </span>
                </button>
                <BenchmarkStatusBadge status={run.status} />
                {!BENCHMARK_ACTIVE_STATUSES.includes(run.status) && (
                  <Button
                    variant="danger"
                    style={{ padding: "4px 10px", fontSize: font.caps }}
                    onClick={() => onDelete(run.id)}
                  >
                    {t("benchmarks.history.delete")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
