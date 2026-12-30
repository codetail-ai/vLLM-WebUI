export const NO_VALUE = "—";

export function formatNumber(value: number | null, digits = 1): string {
  if (value === null) return NO_VALUE;
  return value.toFixed(value >= 100 ? 0 : digits);
}

export function formatMs(ms: number | null): string {
  if (ms === null) return NO_VALUE;
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

export function formatPct(pct: number | null): string {
  return pct === null ? NO_VALUE : `${Math.round(pct)}%`;
}
