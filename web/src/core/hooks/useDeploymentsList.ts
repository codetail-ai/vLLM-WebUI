import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DeploymentOut } from "../api/deployments";
import { listDeployments } from "../api/deployments";
import { fetchRecipes } from "../api/recipes";

export interface DeploymentsListState {
  rows: DeploymentOut[];
  isPending: boolean;
  isError: boolean;
  actions: {
    retryLoad: () => void;
    refresh: () => void;
    repoIdFor: (recipeId: string, variantName: string) => string;
  };
}

export function useDeploymentsList(): DeploymentsListState {
  const queryClient = useQueryClient();
  const listQuery = useQuery({ queryKey: ["deployments"], queryFn: listDeployments });
  const recipesQuery = useQuery({
    queryKey: ["recipes"],
    queryFn: fetchRecipes,
    staleTime: 60_000,
  });

  const { refetch } = listQuery;
  const retryLoad = useCallback(() => {
    void refetch();
  }, [refetch]);

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["deployments"] });
  }, [queryClient]);

  const recipes = recipesQuery.data;
  const repoIdFor = useCallback(
    (recipeId: string, variantName: string) =>
      recipes?.recipes
        .find((r) => r.id === recipeId)
        ?.variants.find((v) => v.name === variantName)?.model_id ?? recipeId,
    [recipes],
  );

  const actions = useMemo(
    () => ({ retryLoad, refresh, repoIdFor }),
    [retryLoad, refresh, repoIdFor],
  );

  return {
    rows: listQuery.data ?? [],
    isPending: listQuery.isPending,
    isError: listQuery.isLoadingError,
    actions,
  };
}
