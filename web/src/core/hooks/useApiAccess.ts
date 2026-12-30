import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDeployment, regenerateApiKey } from "../api/deployments";
import { ApiError } from "../api/http";

export interface ApiAccessState {
  apiKey: string | null;
  servedModelName: string | null;
  baseUrl: string;
  errorKey: string | null;
  actions: {
    regenerate: () => Promise<void>;
  };
}

export function useApiAccess(
  deploymentId: string,
  port: number,
  onChanged: () => void,
): ApiAccessState {
  const queryClient = useQueryClient();
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const detailQuery = useQuery({
    queryKey: ["deployment", deploymentId],
    queryFn: () => getDeployment(deploymentId),
  });
  const detail = detailQuery.data;

  const regenerate = useCallback(async () => {
    setErrorKey(null);
    try {
      await regenerateApiKey(deploymentId);
      void queryClient.invalidateQueries({ queryKey: ["deployment", deploymentId] });
      onChanged();
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.key : "unknown");
    }
  }, [deploymentId, queryClient, onChanged]);

  const actions = useMemo(() => ({ regenerate }), [regenerate]);

  return {
    apiKey: detail?.api_key ?? null,
    servedModelName: detail?.served_model_name ?? null,
    baseUrl: `http://${window.location.hostname}:${port}/v1`,
    errorKey,
    actions,
  };
}
