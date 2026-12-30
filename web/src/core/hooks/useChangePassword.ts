import { useCallback, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { changePassword } from "../api/auth";
import { ApiError } from "../api/http";

export interface ChangePasswordState {
  currentPassword: string;
  newPassword: string;
  confirm: string;
  errorKey: string | null;
  isPending: boolean;
  isSuccess: boolean;
  actions: {
    setCurrentPassword: (value: string) => void;
    setNewPassword: (value: string) => void;
    setConfirm: (value: string) => void;
    submit: () => void;
  };
}

export function useChangePassword(): ChangePasswordState {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mismatch, setMismatch] = useState(false);

  const mutation = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirm("");
    },
  });

  const { mutate } = mutation;
  const submit = useCallback(() => {
    if (newPassword !== confirm) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    mutate();
  }, [newPassword, confirm, mutate]);

  const editNewPassword = useCallback((value: string) => {
    setMismatch(false);
    setNewPassword(value);
  }, []);
  const editConfirm = useCallback((value: string) => {
    setMismatch(false);
    setConfirm(value);
  }, []);

  const actions = useMemo(
    () => ({
      setCurrentPassword,
      setNewPassword: editNewPassword,
      setConfirm: editConfirm,
      submit,
    }),
    [editNewPassword, editConfirm, submit],
  );

  const apiErrorKey = mutation.isError
    ? mutation.error instanceof ApiError
      ? mutation.error.key
      : "unknown"
    : null;

  return {
    currentPassword,
    newPassword,
    confirm,
    errorKey: mismatch ? "validation.password_mismatch" : apiErrorKey,
    isPending: mutation.isPending,
    isSuccess: mutation.isSuccess,
    actions,
  };
}
