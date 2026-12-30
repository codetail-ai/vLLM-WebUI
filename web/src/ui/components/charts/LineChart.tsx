import { useEffect, useState } from "react";
import { capsLabel, colors, font, mono, sans } from "../../theme";
import { niceMax, segments } from "../../lib/chartGeometry";
import { NO_VALUE } from "../../lib/formatMetric";

const DEFAULT_W = 592;
const H = 140;
const PAD = { left: 52, right: 8, top: 8, bottom: 20 };
const PLOT_H = H - PAD.top - PAD.bottom;
const MONO_CHAR_W = 0.6 * font.caps;
const TICK_GAP = 6;

export interface ChartLine {
  label: string;
  color: string;
  values: (number | null)[];
}

function clock(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function latest(values: (number | null)[]): number | null {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return values[i];
  return null;
}

export function LineChart({
  title,
  timestamps,
  lines,
  format,
  yMax,
  emptyText,
}: {
  title: string;
  timestamps: number[];
  lines: ChartLine[];
  format: (value: number) => string;
  yMax?: number;
  emptyText: string;
}) {
  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  const [W, setW] = useState(DEFAULT_W);
  useEffect(() => {
    if (!svg) return;
    const measure = () => {
      const width = svg.getBoundingClientRect().width;
      if (width > 0) setW(width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [svg]);

  const all = lines.flatMap((l) => l.values).filter((v): v is number => v !== null);
  const top = yMax ?? niceMax(Math.max(0, ...all));
  const ticks = [0, 0.5, 1].map((f, i, fs) => {
    const label = format(top * f);
    const dup = i === 1 && (label === format(top * fs[0]) || label === format(top * fs[2]));
    return { f, label: dup ? null : label };
  });
  const left = Math.max(
    PAD.left,
    Math.ceil(Math.max(...ticks.map((t) => (t.label ?? "").length)) * MONO_CHAR_W + TICK_GAP + 4),
  );
  const PLOT_W = W - left - PAD.right;
  const t0 = timestamps[0] ?? 0;
  const span = (timestamps[timestamps.length - 1] ?? 0) - t0;
  const x = (ts: number) => left + (span > 0 ? ((ts - t0) / span) * PLOT_W : PLOT_W / 2);
  const y = (v: number) => PAD.top + PLOT_H - (Math.min(v, top) / top) * PLOT_H;

  return (
    <figure style={{ margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <figcaption
        style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}
      >
        <span style={{ fontFamily: sans, ...capsLabel, color: colors.textSecondary }}>{title}</span>
        <span style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {lines.map((l) => {
            const v = latest(l.values);
            return (
              <span
                key={l.label}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, fontFamily: mono, fontSize: font.caps, color: colors.textPrimary }}
              >
                <span style={{ width: 10, height: 2, background: l.color }} />
                {l.label} {v === null ? NO_VALUE : format(v)}
              </span>
            );
          })}
        </span>
      </figcaption>
      <svg
        ref={setSvg} viewBox={`0 0 ${W} ${H}`} width="100%" height={H}
        role="img" aria-label={title}
      >
        {ticks.map(({ f, label }) => (
          <g key={f}>
            <line
              x1={left} x2={W - PAD.right} y1={y(top * f)} y2={y(top * f)}
              stroke={colors.border}
            />
            {label !== null && (
              <text
                x={left - TICK_GAP} y={y(top * f)} textAnchor="end" dominantBaseline="middle"
                fontFamily={mono} fontSize={font.caps} fill={colors.textSecondary}
              >
                {label}
              </text>
            )}
          </g>
        ))}
        {timestamps.length > 0 && (
          <>
            <text x={left} y={H - 4} fontFamily={mono} fontSize={font.caps} fill={colors.textSecondary}>
              {clock(t0)}
            </text>
            <text
              x={W - PAD.right} y={H - 4} textAnchor="end"
              fontFamily={mono} fontSize={font.caps} fill={colors.textSecondary}
            >
              {clock(t0 + span)}
            </text>
          </>
        )}
        {all.length === 0 ? (
          <text
            x={left + PLOT_W / 2} y={PAD.top + PLOT_H / 2} textAnchor="middle"
            dominantBaseline="middle" fontFamily={sans} fontSize={font.caps} fill={colors.textSecondary}
          >
            {emptyText}
          </text>
        ) : (
          lines.map((l) => {
            const { paths, dots } = segments(
              l.values.map((v, i) => (v === null ? null : ([x(timestamps[i]), y(v)] as const))),
            );
            return (
              <g key={l.label} data-testid="chart-line">
                {paths.map((d) => (
                  <path key={d} d={d} fill="none" stroke={l.color} strokeWidth={1.5} />
                ))}
                {dots.map(([cx, cy]) => (
                  <circle key={`${cx},${cy}`} cx={cx} cy={cy} r={2} fill={l.color} />
                ))}
              </g>
            );
          })
        )}
      </svg>
    </figure>
  );
}
