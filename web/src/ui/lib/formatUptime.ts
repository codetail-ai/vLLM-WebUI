import { uptimeParts } from "../../core/lib/uptime";

export function formatUptime(startedAt: string, nowMs: number, maxUnits: 2 | 3): string {
  const { days, hours, minutes } = uptimeParts(startedAt, nowMs);
  const parts = [days > 0 && `${days}d`, hours > 0 && `${hours}h`, minutes > 0 && `${minutes}m`]
    .filter((p): p is string => Boolean(p));
  if (parts.length === 0) return "0m";
  return parts.slice(0, maxUnits).join(" ");
}
