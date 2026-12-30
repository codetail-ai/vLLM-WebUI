import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  fetchDeploymentMetrics,
  fetchGpuHistory,
  type DeploymentSeriesKey,
  type GpuSeriesKey,
  type MetricSeries,
  type MetricsRange,
} from "../api/metrics";

const HISTORY_POLL_MS = 15_000;

export interface MetricsHistoryState<K extends string> {
  range: MetricsRange;
  data: MetricSeries<K> | null;
  isPending: boolean;
  isError: boolean;
  actions: { selectRange: (range: MetricsRange) => void };
}

function useHistory<K extends string>(
  key: readonly unknown[] | null,
  fetcher: (range: MetricsRange) => Promise<MetricSeries<K>>,
): MetricsHistoryState<K> {
  const [range, setRange] = useState<MetricsRange>("15m");
  const query = useQuery({
    queryKey: [...(key ?? []), range],
    queryFn: () => fetcher(range),
    enabled: key !== null,
    refetchInterval: HISTORY_POLL_MS,
  });
  const actions = useMemo(() => ({ selectRange: setRange }), []);
  return {
    range,
    data: query.data ?? null,
    isPending: query.isPending,
    isError: query.isLoadingError,
    actions,
  };
}

export function useDeploymentMetrics(
  deploymentId: string | null,
): MetricsHistoryState<DeploymentSeriesKey> {
  return useHistory(
    deploymentId === null ? null : ["metrics", "deployment", deploymentId],
    (range) => fetchDeploymentMetrics(deploymentId as string, range),
  );
}

export function useGpuHistory(gpuIndex: number | null): MetricsHistoryState<GpuSeriesKey> {
  return useHistory(
    gpuIndex === null ? null : ["metrics", "gpu", gpuIndex],
    (range) => fetchGpuHistory(gpuIndex as number, range),
  );
}
