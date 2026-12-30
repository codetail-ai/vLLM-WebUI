export type OverridesLike = Record<string, unknown> | null | undefined;

function flattenInto(out: [string, string][], prefix: string, value: unknown): void {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    if (value.length > 0) out.push([prefix, value.map(String).join(" ")]);
    return;
  }
  if (typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      flattenInto(out, prefix ? `${prefix}.${key}` : key, inner);
    }
    return;
  }
  out.push([prefix, String(value)]);
}

export function flattenOverrides(overrides: OverridesLike): [string, string][] {
  const out: [string, string][] = [];
  flattenInto(out, "", overrides ?? {});
  return out;
}

export interface OverrideDiffEntry {
  key: string;
  current: string | null;
  lastGood: string | null;
}

export function overridesDiff(current: OverridesLike, lastGood: OverridesLike): OverrideDiffEntry[] {
  const now = new Map(flattenOverrides(current));
  const good = new Map(flattenOverrides(lastGood));
  const keys = [...now.keys(), ...[...good.keys()].filter((k) => !now.has(k))];
  return keys
    .map((key) => ({ key, current: now.get(key) ?? null, lastGood: good.get(key) ?? null }))
    .filter((entry) => entry.current !== entry.lastGood);
}
