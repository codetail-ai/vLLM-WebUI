import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDeployment, type DeploymentDetailOut } from "../api/deployments";
import { ApiError } from "../api/http";
import { fetchRecipes } from "../api/recipes";

export interface DeploymentDetailState {
  deployment: DeploymentDetailOut | null;
  isPending: boolean;
  notFound: boolean;
  hasError: boolean;
  repoId: string;
  actions: {
    retryLoad: () => void;
    refresh: () => void;
  };
}

export function useDeploymentDetail(id: string): DeploymentDetailState {
  const queryClient = useQueryClient();
  const detailQuery = useQuery({ queryKey: ["deployment", id], queryFn: () => getDeployment(id) });
  const recipesQuery = useQuery({ queryKey: ["recipes"], queryFn: fetchRecipes, staleTime: 60_000 });

  const { refetch } = detailQuery;
  const retryLoad = useCallback(() => {
    void refetch();
  }, [refetch]);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["deployment", id] });
    void queryClient.invalidateQueries({ queryKey: ["deployments"] });
  }, [queryClient, id]);

  const actions = useMemo(() => ({ retryLoad, refresh }), [retryLoad, refresh]);

  const deployment = detailQuery.data ?? null;
  const notFound = detailQuery.error instanceof ApiError && detailQuery.error.status === 404;
  const repoId =
    recipesQuery.data?.recipes
      .find((r) => r.id === deployment?.recipe_id)
      ?.variants.find((v) => v.name === deployment?.variant_name)?.model_id
    ?? deployment?.recipe_id
    ?? "";

  return {
    deployment: notFound ? null : deployment,
    isPending: detailQuery.isPending,
    notFound,
    hasError: detailQuery.isError && !notFound && deployment === null,
    repoId,
    actions,
  };
}
