import { getJson, sendJson } from "./http";

export type ParameterSource = "db" | "env" | "default";

export interface SystemParameter {
  key: string;
  type: "int" | "string" | "secret";
  value: number | string;
  default: number | string;
  source: ParameterSource;
  read_only: boolean;
  min: number | null;
  max: number | null;
}

interface ParametersResponse {
  parameters: SystemParameter[];
}

export const parametersQueryKey = ["settings", "parameters"] as const;

export async function fetchParameters(): Promise<SystemParameter[]> {
  return (await getJson<ParametersResponse>("/api/settings/parameters")).parameters;
}

export async function updateParameters(
  values: Record<string, number | string>,
): Promise<SystemParameter[]> {
  const res = await sendJson("PUT", "/api/settings/parameters", values);
  return ((await res.json()) as ParametersResponse).parameters;
}
