import { useCallback, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchAuthStatus } from "../api/auth";
import { onUnauthorized } from "../api/http";

export interface AuthGateState {
  isPending: boolean;
  hasError: boolean;
  redirectTo: string | null;
  actions: {
    retry: () => void;
  };
}

export function useAuthGate(): AuthGateState {
  const {
    data: status,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["auth", "status"],
    queryFn: fetchAuthStatus,
  });

  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  useEffect(() => onUnauthorized(retry), [retry]);
  const actions = useMemo(() => ({ retry }), [retry]);

  if (status) {
    return {
      isPending: false,
      hasError: false,
      redirectTo: !status.initialized ? "/setup" : !status.authenticated ? "/login" : null,
      actions,
    };
  }
  if (isError) return { isPending: false, hasError: true, redirectTo: null, actions };
  return { isPending: true, hasError: false, redirectTo: null, actions };
}
