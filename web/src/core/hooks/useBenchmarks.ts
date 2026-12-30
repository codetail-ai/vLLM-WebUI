import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BENCHMARK_ACTIVE_STATUSES,
  DEFAULT_BENCHMARK_SCENARIO,
  cancelBenchmark,
  deleteBenchmark,
  getBenchmark,
  listBenchmarks,
  startBenchmark,
  type BenchmarkRun,
  type BenchmarkRunDetail,
  type BenchmarkScenario,
} from "../api/benchmarks";
import { listDeployments, type DeploymentOut } from "../api/deployments";
import { ApiError } from "../api/http";
import { useBenchmarkStream } from "../api/useBenchmarkStream";

const LIST_KEY = ["benchmarks"] as const;
const ACTIVE_POLL_MS = 5000;

export interface BenchmarksState {
  deployments: DeploymentOut[];
  deploymentId: string | null;
  scenario: BenchmarkScenario;
  runs: BenchmarkRun[];
  activeRun: BenchmarkRun | null;
  selectedRunId: string | null;
  selectedRun: BenchmarkRunDetail | null;
  confirmingStart: boolean;
  confirmingDeleteId: string | null;
  errorKey: string | null;
  isPending: boolean;
  isError: boolean;
  actions: {
    selectScenario: (scenario: BenchmarkScenario) => void;
    selectDeployment: (id: string) => void;
    selectRun: (id: string) => void;
    openStart: () => void;
    closeStart: () => void;
    submit: () => Promise<boolean>;
    cancel: () => Promise<void>;
    openDelete: (id: string) => void;
    closeDelete: () => void;
    confirmDelete: () => Promise<void>;
    retryLoad: () => void;
  };
}

function errorKeyOf(error: unknown): string {
  return error instanceof ApiError ? error.key : "unknown";
}

export function useBenchmarks(): BenchmarksState {
  const queryClient = useQueryClient();
  const deploymentsQuery = useQuery({ queryKey: ["deployments"], queryFn: listDeployments });
  const runsQuery = useQuery({
    queryKey: LIST_KEY,
    queryFn: listBenchmarks,
    refetchInterval: (query) =>
      query.state.data?.some((r) => BENCHMARK_ACTIVE_STATUSES.includes(r.status))
        ? ACTIVE_POLL_MS
        : false,
  });
  const [scenario, setScenario] = useState<BenchmarkScenario>(DEFAULT_BENCHMARK_SCENARIO);
  const [pickedDeployment, setPickedDeployment] = useState<string | null>(null);
  const [pickedRun, setPickedRun] = useState<string | null>(null);
  const [confirmingStart, setConfirmingStart] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const deployments = useMemo(
    () => (deploymentsQuery.data ?? []).filter((d) => d.status === "running"),
    [deploymentsQuery.data],
  );
  const deploymentId =
    deployments.find((d) => d.id === pickedDeployment)?.id ?? deployments[0]?.id ?? null;
  const runs = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);
  const activeRun = runs.find((r) => BENCHMARK_ACTIVE_STATUSES.includes(r.status)) ?? null;
  const selectedRunId = pickedRun ?? runs[0]?.id ?? null;

  const detailQuery = useQuery({
    queryKey: [...LIST_KEY, selectedRunId],
    queryFn: () => getBenchmark(selectedRunId as string),
    enabled: selectedRunId !== null,
  });
  const snapshot = detailQuery.data ?? null;
  const streaming =
    snapshot !== null && BENCHMARK_ACTIVE_STATUSES.includes(snapshot.status) ? snapshot.id : null;
  const live = useBenchmarkStream(streaming);
  const selectedRun = live ?? snapshot;

  const liveSettled = live !== null && !BENCHMARK_ACTIVE_STATUSES.includes(live.status);
  useEffect(() => {
    if (liveSettled) void queryClient.invalidateQueries({ queryKey: LIST_KEY });
  }, [liveSettled, queryClient]);

  const submit = useCallback(async () => {
    if (deploymentId === null) return false;
    setErrorKey(null);
    try {
      const started = await startBenchmark({ deployment_id: deploymentId, scenario });
      setConfirmingStart(false);
      setPickedRun(started.id);
      queryClient.setQueryData([...LIST_KEY, started.id], started);
      await queryClient.invalidateQueries({ queryKey: LIST_KEY, exact: true });
      return true;
    } catch (error) {
      setConfirmingStart(false);
      setErrorKey(errorKeyOf(error));
      return false;
    }
  }, [deploymentId, scenario, queryClient]);

  const activeId = activeRun?.id ?? null;
  const cancel = useCallback(async () => {
    if (activeId === null) return;
    setErrorKey(null);
    try {
      const canceled = await cancelBenchmark(activeId);
      queryClient.setQueryData([...LIST_KEY, activeId], canceled);
      await queryClient.invalidateQueries({ queryKey: LIST_KEY, exact: true });
    } catch (error) {
      setErrorKey(errorKeyOf(error));
    }
  }, [activeId, queryClient]);

  const confirmDelete = useCallback(async () => {
    if (confirmingDeleteId === null) return;
    setErrorKey(null);
    try {
      await deleteBenchmark(confirmingDeleteId);
      if (pickedRun === confirmingDeleteId) setPickedRun(null);
      await queryClient.invalidateQueries({ queryKey: LIST_KEY, exact: true });
    } catch (error) {
      setErrorKey(errorKeyOf(error));
    }
    setConfirmingDeleteId(null);
  }, [confirmingDeleteId, pickedRun, queryClient]);

  const { refetch: refetchRuns } = runsQuery;
  const { refetch: refetchDeployments } = deploymentsQuery;
  const retryLoad = useCallback(() => {
    void refetchRuns();
    void refetchDeployments();
  }, [refetchRuns, refetchDeployments]);

  const actions = useMemo(
    () => ({
      selectScenario: setScenario,
      selectDeployment: setPickedDeployment,
      selectRun: setPickedRun,
      openStart: () => {
        setErrorKey(null);
        setConfirmingStart(true);
      },
      closeStart: () => setConfirmingStart(false),
      submit,
      cancel,
      openDelete: setConfirmingDeleteId,
      closeDelete: () => setConfirmingDeleteId(null),
      confirmDelete,
      retryLoad,
    }),
    [submit, cancel, confirmDelete, retryLoad],
  );

  return {
    deployments,
    deploymentId,
    scenario,
    runs,
    activeRun,
    selectedRunId,
    selectedRun,
    confirmingStart,
    confirmingDeleteId,
    errorKey,
    isPending: deploymentsQuery.isPending || runsQuery.isPending,
    isError: deploymentsQuery.isLoadingError || runsQuery.isLoadingError,
    actions,
  };
}
