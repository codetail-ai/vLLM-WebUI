import type { TFunction } from "i18next";
import { ApiError } from "../api/http";

export const keyOf = (err: unknown): string => (err instanceof ApiError ? err.key : "unknown");

export function translateErrorKey(
  t: TFunction,
  key: string | null,
  params: Record<string, unknown> = {},
): string | null {
  if (key === null) return null;
  return t(`errors.${key}`, { ...params, defaultValue: t("errors.unknown") });
}
