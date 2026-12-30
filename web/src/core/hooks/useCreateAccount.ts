import { useCallback, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { setup } from "../api/auth";
import { ApiError } from "../api/http";

export interface CreateAccountState {
  username: string;
  password: string;
  confirm: string;
  confirmMatches: boolean;
  errorKey: string | null;
  isPending: boolean;
  actions: {
    setUsername: (value: string) => void;
    setPassword: (value: string) => void;
    setConfirm: (value: string) => void;
    submit: () => void;
  };
}

export function useCreateAccount(): CreateAccountState {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const mutation = useMutation({
    mutationFn: setup,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["auth", "status"] }),
  });

  const { mutate } = mutation;
  const submit = useCallback(() => {
    if (password !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    mutate({ username: username.trim(), password });
  }, [username, password, confirm, mutate]);

  const editPassword = useCallback((value: string) => {
    setMismatch(false);
    setPassword(value);
  }, []);
  const editConfirm = useCallback((value: string) => {
    setMismatch(false);
    setConfirm(value);
  }, []);

  const actions = useMemo(
    () => ({ setUsername, setPassword: editPassword, setConfirm: editConfirm, submit }),
    [editPassword, editConfirm, submit],
  );

  const apiErrorKey = mutation.isError
    ? mutation.error instanceof ApiError
      ? mutation.error.key
      : "unknown"
    : null;

  return {
    username,
    password,
    confirm,
    confirmMatches: confirm.length > 0 && confirm === password,
    errorKey: mismatch ? "validation.password_mismatch" : apiErrorKey,
    isPending: mutation.isPending,
    actions,
  };
}
