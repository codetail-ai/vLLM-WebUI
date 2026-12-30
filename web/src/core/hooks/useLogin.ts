import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAuthStatus, login } from "../api/auth";
import { ApiError } from "../api/http";

export interface LoginState {
  redirectTo: string | null;
  username: string;
  password: string;
  errorKey: string | null;
  isPending: boolean;
  actions: {
    setUsername: (value: string) => void;
    setPassword: (value: string) => void;
    submit: () => void;
  };
}

export function useLogin(): LoginState {
  const queryClient = useQueryClient();
  const { data: status } = useQuery({
    queryKey: ["auth", "status"],
    queryFn: fetchAuthStatus,
  });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [missingFields, setMissingFields] = useState(false);
  const mutation = useMutation({
    mutationFn: login,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["auth", "status"] }),
  });

  const { mutate } = mutation;
  const submit = useCallback(() => {
    if (!username.trim() || !password) {
      setMissingFields(true);
      return;
    }
    setMissingFields(false);
    mutate({ username: username.trim(), password });
  }, [username, password, mutate]);

  const actions = useMemo(
    () => ({ setUsername, setPassword, submit }),
    [submit],
  );

  const apiErrorKey = mutation.isError
    ? mutation.error instanceof ApiError
      ? mutation.error.key
      : "unknown"
    : null;

  return {
    redirectTo: status?.authenticated ? "/" : status && !status.initialized ? "/setup" : null,
    username,
    password,
    errorKey: missingFields ? "validation.required_fields" : apiErrorKey,
    isPending: mutation.isPending,
    actions,
  };
}
