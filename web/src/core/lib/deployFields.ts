import type { OverrideValues } from "../hooks/useDeployLifecycle";

export interface FieldError {
  key: string;
  params?: Record<string, number>;
}

export type OverrideFieldErrors = Partial<Record<keyof OverrideValues, FieldError>>;

const WHOLE_NUMBER = /^\d+$/;

function wholeNumberError(value: string, min: number, max: number): FieldError | null {
  const text = value.trim();
  if (text === "") return null;
  if (!WHOLE_NUMBER.test(text)) return { key: "settings.not_integer" };
  const number = Number(text);
  return number >= min && number <= max
    ? null
    : { key: "settings.out_of_range", params: { min, max } };
}

export function portError(value: string): FieldError | null {
  return wholeNumberError(value, 1, 65535);
}

export function startupTimeoutError(value: string): FieldError | null {
  return wholeNumberError(value, 1, 1440);
}

function maxModelLenError(value: string): FieldError | null {
  const text = value.trim();
  return text === "" || (WHOLE_NUMBER.test(text) && Number(text) > 0)
    ? null
    : { key: "validation.positive_integer" };
}

function gpuMemoryUtilizationError(value: string): FieldError | null {
  const text = value.trim();
  return text === "" || (Number(text) > 0 && Number(text) <= 1)
    ? null
    : { key: "validation.ratio" };
}

export function overrideFieldErrors(values: OverrideValues): OverrideFieldErrors {
  const found: [keyof OverrideValues, FieldError | null][] = [
    ["port", portError(values.port)],
    ["maxModelLen", maxModelLenError(values.maxModelLen)],
    ["gpuMemoryUtilization", gpuMemoryUtilizationError(values.gpuMemoryUtilization)],
    ["startupTimeoutMinutes", startupTimeoutError(values.startupTimeoutMinutes)],
  ];
  return Object.fromEntries(found.filter(([, error]) => error !== null));
}
