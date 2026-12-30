import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type FieldErrors } from "../api/http";
import {
  fetchParameters,
  parametersQueryKey,
  type SystemParameter,
  updateParameters,
} from "../api/parameters";

export interface ParameterRow extends SystemParameter {
  draft: string;
  dirty: boolean;
  error: { key: string; params: Record<string, unknown> } | null;
}

export interface SystemParametersState {
  parameters: ParameterRow[];
  dirtyCount: number;
  isPending: boolean;
  isError: boolean;
  errorKey: string | null;
  actions: {
    setDraft: (key: string, value: string) => void;
    cancel: () => void;
    save: () => Promise<boolean>;
  };
}

function toPayloadValue(param: SystemParameter, draft: string): number | string {
  return param.type === "int" && /^-?\d+$/.test(draft.trim()) ? Number(draft) : draft;
}

export function useSystemParameters(): SystemParametersState {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: parametersQueryKey, queryFn: fetchParameters });
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const parameters = useMemo<ParameterRow[]>(
    () =>
      (query.data ?? []).map((param) => {
        const draft = edits[param.key] ?? String(param.value);
        return {
          ...param,
          draft,
          dirty: draft !== String(param.value),
          error: fieldErrors[param.key] ?? null,
        };
      }),
    [query.data, edits, fieldErrors],
  );
  const dirtyRows = parameters.filter((row) => row.dirty);

  const setDraft = useCallback((key: string, value: string) => {
    setEdits((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const { [key]: _removed, ...rest } = prev;
      return rest;
    });
  }, []);

  const cancel = useCallback(() => {
    setEdits({});
    setFieldErrors({});
    setErrorKey(null);
  }, []);

  const save = useCallback(async () => {
    setErrorKey(null);
    setFieldErrors({});
    const payload = Object.fromEntries(
      dirtyRows.map((row) => [row.key, toPayloadValue(row, row.draft)]),
    );
    try {
      queryClient.setQueryData(parametersQueryKey, await updateParameters(payload));
      setEdits({});
      return true;
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.key : "unknown");
      setFieldErrors(err instanceof ApiError && err.fields ? err.fields : {});
      return false;
    }
  }, [dirtyRows, queryClient]);

  const actions = useMemo(() => ({ setDraft, cancel, save }), [setDraft, cancel, save]);

  return {
    parameters,
    dirtyCount: dirtyRows.length,
    isPending: query.isPending,
    isError: query.isLoadingError,
    errorKey,
    actions,
  };
}
