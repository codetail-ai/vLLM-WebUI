import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAuthStatus, logout } from "../api/auth";
import { fetchHardware, hardwareQueryKey, shortGpuName } from "../api/hardware";

export interface AccountMenuGpu {
  count: number;
  name: string;
  totalVramGb: number;
}

export interface AccountMenuState {
  username: string | null;
  hardwareLoaded: boolean;
  gpu: AccountMenuGpu | null;
  actions: { logout: () => void };
}

export function useAccountMenu(): AccountMenuState {
  const queryClient = useQueryClient();
  const authQuery = useQuery({ queryKey: ["auth", "status"], queryFn: fetchAuthStatus });
  const hardwareQuery = useQuery({
    queryKey: hardwareQueryKey,
    queryFn: fetchHardware,
    staleTime: 30_000,
  });
  const mutation = useMutation({
    mutationFn: logout,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["auth", "status"] }),
  });

  const { mutate, isPending } = mutation;
  const doLogout = useCallback(() => {
    if (isPending) return;
    mutate();
  }, [isPending, mutate]);

  const actions = useMemo(() => ({ logout: doLogout }), [doLogout]);

  const hw = hardwareQuery.data;
  return {
    username: authQuery.data?.username ?? null,
    hardwareLoaded: hw != null,
    gpu:
      hw != null && hw.status === "ok" && hw.gpus.length > 0
        ? {
            count: hw.gpus.length,
            name: shortGpuName(hw.gpus[0].name),
            totalVramGb: hw.total_vram_gb,
          }
        : null,
    actions,
  };
}
