import { useCallback, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { logoutAll } from "../api/auth";
import { ApiError } from "../api/http";

export interface LogoutAllState {
  errorKey: string | null;
  actions: {
    logoutAll: () => Promise<void>;
  };
}

export function useLogoutAll(): LogoutAllState {
  const queryClient = useQueryClient();
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const doLogoutAll = useCallback(async () => {
    setErrorKey(null);
    try {
      await logoutAll();
      await queryClient.invalidateQueries({ queryKey: ["auth", "status"] });
    } catch (err) {
      setErrorKey(err instanceof ApiError ? err.key : "unknown");
    }
  }, [queryClient]);

  const actions = useMemo(() => ({ logoutAll: doLogoutAll }), [doLogoutAll]);
  return { errorKey, actions };
}
