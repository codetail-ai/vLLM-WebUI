import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { listDeployments, type DeploymentOut } from "../api/deployments";
import { fetchHardware, hardwareQueryKey, type HardwareInfo } from "../api/hardware";
import { fetchServicesMetrics, type ServiceMetrics, type ServicesMetrics } from "../api/metrics";
import { fetchRecipes, type RecipeListItem } from "../api/recipes";
import { useHardwareStream } from "../api/useHardwareStream";
import { collectAttention, type AttentionItem } from "../lib/attention";

const DEPLOYMENTS_POLL_MS = 5000;
const HARDWARE_POLL_MS = 3000;

export interface DashboardState {
  hardware: HardwareInfo | null;
  rows: DeploymentOut[];
  recipes: RecipeListItem[];
  serviceMetrics: Record<string, ServiceMetrics>;
  metricsSummary: ServicesMetrics["summary"] | null;
  attention: AttentionItem[];
  isPending: boolean;
  isError: boolean;
  actions: {
    retryLoad: () => void;
  };
}

export function useDashboard(): DashboardState {
  const live = useHardwareStream();
  const hardwareQuery = useQuery({
    queryKey: hardwareQueryKey,
    queryFn: fetchHardware,
    staleTime: 30_000,
    refetchInterval: HARDWARE_POLL_MS,
  });
  const deploymentsQuery = useQuery({
    queryKey: ["deployments"],
    queryFn: listDeployments,
    refetchInterval: DEPLOYMENTS_POLL_MS,
  });
  const metricsQuery = useQuery({
    queryKey: ["metrics", "services"],
    queryFn: fetchServicesMetrics,
    refetchInterval: DEPLOYMENTS_POLL_MS,
  });
  const recipesQuery = useQuery({
    queryKey: ["recipes"],
    queryFn: fetchRecipes,
    staleTime: 60_000,
  });

  const { refetch } = deploymentsQuery;
  const retryLoad = useCallback(() => {
    void refetch();
  }, [refetch]);
  const actions = useMemo(() => ({ retryLoad }), [retryLoad]);

  const hardware = live ?? hardwareQuery.data ?? null;
  const rows = useMemo(() => deploymentsQuery.data ?? [], [deploymentsQuery.data]);
  const serviceMetrics = useMemo(
    () => Object.fromEntries((metricsQuery.data?.services ?? []).map((m) => [m.deployment_id, m])),
    [metricsQuery.data],
  );
  const attention = useMemo(() => collectAttention(rows, hardware), [rows, hardware]);

  return {
    hardware,
    rows,
    recipes: recipesQuery.data?.recipes ?? [],
    serviceMetrics,
    metricsSummary: metricsQuery.data?.summary ?? null,
    attention,
    isPending: deploymentsQuery.isPending,
    isError: deploymentsQuery.isLoadingError,
    actions,
  };
}
