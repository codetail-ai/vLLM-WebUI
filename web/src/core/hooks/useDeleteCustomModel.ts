import { useCallback, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { keyOf } from "../i18n/errors";
import { deleteCustomModel } from "../api/recipes";

export interface DeleteCustomModelState {
  isOpen: boolean;
  isPending: boolean;
  errorKey: string | null;
  actions: {
    openDelete: () => void;
    closeDelete: () => void;
    confirmDelete: () => Promise<void>;
  };
}

export function useDeleteCustomModel(
  recipeId: string,
  onDeleted: () => void,
): DeleteCustomModelState {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const mutation = useMutation({
    mutationFn: () => deleteCustomModel(recipeId),
    onSuccess: async () => {
      setIsOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["recipes"] });
      onDeleted();
    },
  });

  const { mutateAsync, reset } = mutation;
  const openDelete = useCallback(() => setIsOpen(true), []);
  const closeDelete = useCallback(() => {
    setIsOpen(false);
    reset();
  }, [reset]);
  const confirmDelete = useCallback(async () => {
    await mutateAsync().catch(() => {});
  }, [mutateAsync]);

  const actions = useMemo(
    () => ({ openDelete, closeDelete, confirmDelete }),
    [openDelete, closeDelete, confirmDelete],
  );

  return {
    isOpen,
    isPending: mutation.isPending,
    errorKey: mutation.isError ? keyOf(mutation.error) : null,
    actions,
  };
}
