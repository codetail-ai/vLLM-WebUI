export interface EnvRow {
  key: string;
  value: string;
}

export const ENV_KEY_PATTERN = /^[A-Z_][A-Z0-9_]*$/;

export const RESERVED_ENV_KEYS = new Set([
  "CUDA_VISIBLE_DEVICES",
  "NVIDIA_VISIBLE_DEVICES",
  "VLLM_API_KEY",
]);

export function parseEnv(text: string): EnvRow[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const at = line.indexOf("=");
      return at < 0 ? { key: line, value: "" } : { key: line.slice(0, at), value: line.slice(at + 1) };
    });
}

export function serializeEnv(rows: EnvRow[]): string {
  return rows
    .filter((row) => row.key.trim() !== "")
    .map((row) => `${row.key.trim()}=${row.value}`)
    .join("\n");
}

export function envToRecord(text: string): Record<string, string> {
  return Object.fromEntries(parseEnv(text).map((row) => [row.key, row.value]));
}

export function recordToEnv(env: Record<string, string> | undefined): string {
  return serializeEnv(Object.entries(env ?? {}).map(([key, value]) => ({ key, value })));
}
