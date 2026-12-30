import { useCallback, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ApiError } from "../api/http";
import { registerLocalPath, type DownloadOut } from "../api/models";

export interface LocalPathRegisterState {
  path: string;
  canSubmit: boolean;
  errorKey: string | null;
  isPending: boolean;
  actions: {
    setPath: (value: string) => void;
    submit: () => void;
  };
}

export function useLocalPathRegister({
  recipeId,
  variantName,
  onRegistered,
}: {
  recipeId: string;
  variantName: string;
  onRegistered: (download: DownloadOut) => void;
}): LocalPathRegisterState {
  const [path, setPath] = useState("");
  const mutation = useMutation({
    mutationFn: () =>
      registerLocalPath({ recipe_id: recipeId, variant_name: variantName, path }),
    onSuccess: (download) => onRegistered(download),
  });

  const { mutate } = mutation;
  const submit = useCallback(() => {
    mutate();
  }, [mutate]);

  const actions = useMemo(() => ({ setPath, submit }), [submit]);

  return {
    path,
    canSubmit: path.length > 0,
    errorKey: mutation.isError
      ? mutation.error instanceof ApiError
        ? mutation.error.key
        : "unknown"
      : null,
    isPending: mutation.isPending,
    actions,
  };
}
