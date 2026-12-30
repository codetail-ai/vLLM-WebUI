export interface UptimeParts {
  days: number;
  hours: number;
  minutes: number;
}

export function uptimeParts(startedAt: string, nowMs: number): UptimeParts {
  const totalMinutes = Math.max(0, Math.floor((nowMs - Date.parse(startedAt)) / 60_000));
  return {
    days: Math.floor(totalMinutes / 1440),
    hours: Math.floor((totalMinutes % 1440) / 60),
    minutes: totalMinutes % 60,
  };
}
