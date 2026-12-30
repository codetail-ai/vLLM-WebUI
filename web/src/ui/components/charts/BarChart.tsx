import { capsLabel, colors, font, mono, sans } from "../../theme";
import { niceMax } from "../../lib/chartGeometry";
import { NO_VALUE } from "../../lib/formatMetric";

const W = 360;
const H = 160;
const PAD = { left: 44, right: 8, top: 18, bottom: 22 };
const PLOT_H = H - PAD.top - PAD.bottom;
const MONO_CHAR_W = 0.6 * font.caps;
const TICK_GAP = 6;

export interface Bar {
  label: string;
  value: number | null;
}

export function BarChart({
  title,
  bars,
  format,
  yMax,
}: {
  title: string;
  bars: Bar[];
  format: (value: number) => string;
  yMax?: number;
}) {
  const values = bars.map((b) => b.value).filter((v): v is number => v !== null);
  const top = yMax ?? niceMax(Math.max(0, ...values));
  const ticks = [0, 0.5, 1].map((f) => ({ f, label: format(top * f) }));
  const left = Math.max(
    PAD.left,
    Math.ceil(Math.max(...ticks.map((t) => t.label.length)) * MONO_CHAR_W + TICK_GAP + 4),
  );
  const PLOT_W = W - left - PAD.right;
  const slot = PLOT_W / Math.max(bars.length, 1);
  const barW = Math.min(36, slot * 0.6);
  const y = (v: number) => PAD.top + PLOT_H - (Math.min(v, top) / top) * PLOT_H;

  return (
    <figure style={{ margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
      <figcaption style={{ fontFamily: sans, ...capsLabel, color: colors.textSecondary }}>
        {title}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={title}>
        {ticks.map(({ f, label }) => (
          <g key={f}>
            <line
              x1={left} x2={W - PAD.right} y1={y(top * f)} y2={y(top * f)}
              stroke={colors.border}
            />
            <text
              x={left - TICK_GAP} y={y(top * f)} textAnchor="end" dominantBaseline="middle"
              fontFamily={mono} fontSize={font.caps} fill={colors.textSecondary}
            >
              {label}
            </text>
          </g>
        ))}
        {bars.map((b, i) => {
          const cx = left + slot * (i + 0.5);
          return (
            <g key={b.label}>
              {b.value !== null && (
                <rect
                  data-testid="chart-bar"
                  x={cx - barW / 2} y={y(b.value)} width={barW}
                  height={PAD.top + PLOT_H - y(b.value)} fill={colors.accent}
                />
              )}
              <text
                x={cx} y={(b.value === null ? PAD.top + PLOT_H : y(b.value)) - 4}
                textAnchor="middle" fontFamily={mono} fontSize={font.caps}
                fill={colors.textPrimary}
              >
                {b.value === null ? NO_VALUE : format(b.value)}
              </text>
              <text
                x={cx} y={H - 4} textAnchor="middle" fontFamily={mono} fontSize={font.caps}
                fill={colors.textSecondary}
              >
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
