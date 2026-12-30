import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchAuthStatus } from "../api/auth";

export type SetupStep = "welcome" | "create";

export interface SetupGateState {
  isPending: boolean;
  hasError: boolean;
  redirectTo: string | null;
  step: SetupStep;
  actions: {
    continueToCreate: () => void;
    retry: () => void;
  };
}

export function useSetupGate(): SetupGateState {
  const {
    data: status,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["auth", "status"],
    queryFn: fetchAuthStatus,
  });
  const [step, setStep] = useState<SetupStep>("welcome");

  const continueToCreate = useCallback(() => setStep("create"), []);
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const actions = useMemo(() => ({ continueToCreate, retry }), [continueToCreate, retry]);

  if (status) {
    return {
      isPending: false,
      hasError: false,
      redirectTo: status.authenticated ? "/" : status.initialized ? "/login" : null,
      step,
      actions,
    };
  }
  if (isError) {
    return { isPending: false, hasError: true, redirectTo: null, step, actions };
  }
  return { isPending: true, hasError: false, redirectTo: null, step, actions };
}
