import { useCallback, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { keyOf } from "../i18n/errors";
import {
  checkWeights as checkWeightsApi,
  createCustomModel,
  type CustomModelInput,
  type CustomModelSource,
  type WeightCheck,
} from "../api/recipes";

export interface CustomModelForm {
  source: CustomModelSource;
  repoId: string;
  revision: string;
  localPath: string;
  name: string;
  contextLength: string;
  vramReferenceGb: string;
}

const emptyForm: CustomModelForm = {
  source: "hf",
  repoId: "",
  revision: "",
  localPath: "",
  name: "",
  contextLength: "",
  vramReferenceGb: "",
};

const REPO_ID = /^[^/\s]+\/[^/\s]+$/;

export interface RegisterCustomModelState {
  form: CustomModelForm;
  canSubmit: boolean;
  isPending: boolean;
  errorKey: string | null;
  duplicateId: string | null;
  weightCheck: WeightCheck | null;
  isChecking: boolean;
  checkErrorKey: string | null;
  actions: {
    setField: <K extends keyof CustomModelForm>(key: K, value: CustomModelForm[K]) => void;
    checkWeights: () => Promise<void>;
    submit: () => Promise<void>;
  };
}

function toInput(form: CustomModelForm): CustomModelInput {
  const input: CustomModelInput = { source: form.source };
  if (form.source === "local") {
    input.local_path = form.localPath.trim();
  } else {
    input.repo_id = form.repoId.trim();
    if (form.revision.trim()) input.revision = form.revision.trim();
  }
  if (form.name.trim()) input.name = form.name.trim();
  if (form.contextLength.trim()) input.context_length = Number(form.contextLength);
  if (form.vramReferenceGb.trim()) input.vram_reference_gb = Number(form.vramReferenceGb);
  return input;
}

export function useRegisterCustomModel(
  onRegistered: (recipeId: string) => void,
): RegisterCustomModelState {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<CustomModelForm>(emptyForm);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [weightCheck, setWeightCheck] = useState<WeightCheck | null>(null);

  const register = useMutation({
    mutationFn: () => createCustomModel(toInput(form)),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["recipes"] });
      if (created.duplicate) setDuplicateId(created.id);
      else onRegistered(created.id);
    },
  });
  const check = useMutation({
    mutationFn: () => checkWeightsApi(form.localPath.trim()),
    onSuccess: setWeightCheck,
  });

  const setField = useCallback(
    <K extends keyof CustomModelForm>(key: K, value: CustomModelForm[K]) => {
      setForm((prev) => ({ ...prev, [key]: value }));
      setDuplicateId(null);
      if (key === "localPath") setWeightCheck(null);
    },
    [],
  );
  const { mutateAsync: registerAsync } = register;
  const submit = useCallback(async () => {
    await registerAsync().catch(() => {});
  }, [registerAsync]);
  const { mutateAsync: checkAsync } = check;
  const checkWeights = useCallback(async () => {
    await checkAsync().catch(() => {});
  }, [checkAsync]);

  const actions = useMemo(
    () => ({ setField, checkWeights, submit }),
    [setField, checkWeights, submit],
  );

  const canSubmit =
    form.source === "local" ? form.localPath.trim().length > 0 : REPO_ID.test(form.repoId.trim());

  return {
    form,
    canSubmit,
    isPending: register.isPending,
    errorKey: register.isError ? keyOf(register.error) : null,
    duplicateId,
    weightCheck,
    isChecking: check.isPending,
    checkErrorKey: check.isError ? keyOf(check.error) : null,
    actions,
  };
}
