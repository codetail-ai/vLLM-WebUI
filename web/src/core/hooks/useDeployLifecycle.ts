import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  cancelDeployment,
  createDeployment,
  DEPLOYMENT_CANCELLABLE_STATUSES,
  findDeployment,
  getDeployment,
  listEngineImages,
  precheckDeployment,
  retryDeployment,
  updateDeploymentConfig,
  type DeploymentStatus,
  type DeployPrecheckResult,
  type DeploymentOut,
  type EngineImages,
  type LogLine,
} from "../api/deployments";
import { ApiError } from "../api/http";
import { keyOf } from "../i18n/errors";
import { overrideFieldErrors, type OverrideFieldErrors } from "../lib/deployFields";
import { envToRecord, recordToEnv } from "../lib/envVars";
import { joinArgs } from "../lib/vllmFlags";
import { defaultServedModelName, fetchRecipe, type RecipeDetail, type RecipeVariant } from "../api/recipes";
import { useDeploymentStream } from "../api/useDeploymentStream";

export interface OverrideValues {
  port: string;
  servedModelName: string;
  maxModelLen: string;
  gpuMemoryUtilization: string;
  extraArgs: string;
  startupTimeoutMinutes: string;
  imageTag: string;
  env: string;
}

const PRECHECK_DEBOUNCE_MS = 400;

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export interface OverrideChange {
  field: keyof OverrideValues;
  from: string;
  to: string;
}

export interface DeployLifecycleState {
  recipe: RecipeDetail | undefined;
  variant: RecipeVariant | undefined;
  isPending: boolean;
  isNotFound: boolean;
  hasError: boolean;
  canUseModelScope: boolean | undefined;
  check: DeployPrecheckResult | null;
  engineImages: EngineImages | undefined;
  deployment: DeploymentOut | null | undefined;
  status: DeploymentStatus | undefined;
  canCancel: boolean;
  errorKey: string | null;
  errorParams: DeploymentOut["error_params"];
  failureLog: string | null;
  failedAt: string | null;
  logs: LogLine[];
  overrides: OverrideValues;
  fieldErrors: OverrideFieldErrors;
  changes: OverrideChange[];
  defaultMaxModelLen: string;
  defaultGpuMemoryUtilization: string;
  args: string[];
  locked: boolean;
  actionErrorKey: string | null;
  actions: {
    setOverrides: (next: OverrideValues) => void;
    start: () => Promise<void>;
    retry: (port?: number, startupTimeoutMinutes?: number) => Promise<void>;
    applyConfig: () => Promise<void>;
    cancel: () => Promise<void>;
    clearActionError: () => void;
    reload: () => void;
  };
}

const EMPTY_OVERRIDES: OverrideValues = {
  port: "",
  servedModelName: "",
  maxModelLen: "",
  gpuMemoryUtilization: "",
  extraArgs: "",
  startupTimeoutMinutes: "",
  imageTag: "",
  env: "",
};

function defaultReasoningArgs(recipe: RecipeDetail, variant: RecipeVariant): string[] {
  const args = recipe.features.reasoning?.args ?? [];
  if (args.length !== 2 || args[0] !== "--reasoning-parser") return [];
  return variant.thinking_default === false
    ? [...args, "--default-chat-template-kwargs", '{"enable_thinking": false}']
    : args;
}

export function useDeployLifecycle(
  recipeId: string,
  variantName: string,
  editing = false,
): DeployLifecycleState {
  const recipeQuery = useQuery({
    queryKey: ["recipe", recipeId],
    queryFn: () => fetchRecipe(recipeId),
    enabled: recipeId.length > 0,
  });
  const recipe = recipeQuery.data;
  const variant = recipe?.variants.find((v) => v.name === variantName);

  const [deployment, setDeployment] = useState<DeploymentOut | null | undefined>(undefined);
  const [overrides, setOverrides] = useState<OverrideValues>(EMPTY_OVERRIDES);
  const [baseline, setBaseline] = useState<OverrideValues>(EMPTY_OVERRIDES);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [deployGen, setDeployGen] = useState(0);
  const deployChecked = useRef(false);
  const [prefilled, setPrefilled] = useState(false);

  useEffect(() => {
    if (!recipeId || !variantName || deployChecked.current) return;
    deployChecked.current = true;
    findDeployment(recipeId, variantName).then(
      (existing) => setDeployment(existing),
      () => setDeployment(null),
    );
  }, [recipeId, variantName]);

  const args = useMemo(
    () =>
      recipe && variant
        ? [...recipe.base_args, ...variant.extra_args, ...defaultReasoningArgs(recipe, variant)]
        : [],
    [recipe, variant],
  );
  const maxLenIndex = args.indexOf("--max-model-len");
  const defaultMaxModelLen =
    maxLenIndex >= 0 ? args[maxLenIndex + 1] : recipe?.context_length ? String(recipe.context_length) : "";
  const gpuUtilIndex = args.indexOf("--gpu-memory-utilization");
  const defaultGpuMemoryUtilization = gpuUtilIndex >= 0 ? args[gpuUtilIndex + 1] : "";

  const editedGpuUtil = useDebouncedValue(overrides.gpuMemoryUtilization, PRECHECK_DEBOUNCE_MS);
  const editedImageTag = useDebouncedValue(overrides.imageTag, PRECHECK_DEBOUNCE_MS);
  const editedGpuUtilNum = Number(editedGpuUtil);
  const precheckGpuUtil =
    editedGpuUtil !== "" && editedGpuUtil !== defaultGpuMemoryUtilization &&
    editedGpuUtilNum > 0 && editedGpuUtilNum <= 1
      ? editedGpuUtilNum
      : null;
  const deployCheckQuery = useQuery({
    queryKey: [
      "deployPrecheck", recipeId, variantName, deployment?.id ?? null,
      precheckGpuUtil, editedImageTag,
    ],
    queryFn: () =>
      precheckDeployment({
        recipe_id: recipeId,
        variant_name: variantName,
        deployment_id: deployment?.id,
        params: precheckGpuUtil != null ? { gpu_memory_utilization: precheckGpuUtil } : {},
        image_tag: editedImageTag || undefined,
      }),
    enabled: Boolean(recipe && variant) && deployment !== undefined,
    placeholderData: keepPreviousData,
  });
  const check = deployCheckQuery.data ?? null;

  const engineImagesQuery = useQuery({
    queryKey: ["engineImages", variant?.min_vllm_version ?? null],
    queryFn: () => listEngineImages(variant?.min_vllm_version ?? null),
    enabled: Boolean(variant),
  });

  useEffect(() => {
    if (prefilled || !variant || deployment === undefined) return;
    if (deployment) {
      setPrefilled(true);
      const params = deployment.engine_overrides?.params ?? {};
      const timeout = deployment.engine_overrides?.startup_timeout_minutes;
      const current = {
        port: deployment.port ? String(deployment.port) : "",
        servedModelName: deployment.served_model_name,
        maxModelLen:
          params.max_model_len != null ? String(params.max_model_len) : defaultMaxModelLen,
        gpuMemoryUtilization:
          params.gpu_memory_utilization != null
            ? String(params.gpu_memory_utilization)
            : defaultGpuMemoryUtilization,
        extraArgs: joinArgs(deployment.engine_overrides?.extra_args ?? []),
        startupTimeoutMinutes: timeout != null ? String(timeout) : "",
        imageTag: deployment.engine_overrides?.image_tag ?? "",
        env: recordToEnv(deployment.engine_overrides?.env),
      };
      setOverrides(current);
      setBaseline(current);
      return;
    }
    if (!check) return;
    setPrefilled(true);
    setOverrides({
      port: check.port != null ? String(check.port) : "",
      servedModelName: defaultServedModelName(variant.model_id),
      maxModelLen: defaultMaxModelLen,
      gpuMemoryUtilization: defaultGpuMemoryUtilization,
      extraArgs: "",
      startupTimeoutMinutes: "",
      imageTag: "",
      env: "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check, variant, deployment]);

  const { event, logs } = useDeploymentStream(deployment ?? null, deployGen);
  const live = event?.status ?? deployment?.status;
  const status = live === "deleted" ? deployment?.status : live;
  const buildParams = useCallback(() => {
    const params: Record<string, number> = {};
    if (overrides.maxModelLen && overrides.maxModelLen !== defaultMaxModelLen) {
      params.max_model_len = Number(overrides.maxModelLen);
    }
    if (
      overrides.gpuMemoryUtilization &&
      overrides.gpuMemoryUtilization !== defaultGpuMemoryUtilization
    ) {
      params.gpu_memory_utilization = Number(overrides.gpuMemoryUtilization);
    }
    return params;
  }, [overrides, defaultMaxModelLen, defaultGpuMemoryUtilization]);

  const startupTimeout = overrides.startupTimeoutMinutes
    ? Number(overrides.startupTimeoutMinutes)
    : undefined;
  const imageTag = overrides.imageTag || undefined;
  const env = useMemo(
    () => (overrides.env ? envToRecord(overrides.env) : undefined),
    [overrides.env],
  );

  const fieldErrors = useMemo(() => overrideFieldErrors(overrides), [overrides]);
  const submittable = prefilled && Object.keys(fieldErrors).length === 0;

  const start = useCallback(async () => {
    if (!submittable) return;
    setActionErrorKey(null);
    try {
      const created = await createDeployment({
        recipe_id: recipeId,
        variant_name: variantName,
        port: overrides.port ? Number(overrides.port) : undefined,
        served_model_name: overrides.servedModelName || undefined,
        params: buildParams(),
        extra_args: overrides.extraArgs || undefined,
        startup_timeout_minutes: startupTimeout,
        image_tag: imageTag,
        env,
      });
      setDeployGen((g) => g + 1);
      setDeployment(created);
    } catch (error) {
      setActionErrorKey(keyOf(error));
    }
  }, [submittable, recipeId, variantName, overrides, buildParams, startupTimeout, imageTag, env]);

  const retry = useCallback(
    async (port?: number, startupTimeoutMinutes?: number) => {
      if (!deployment || !submittable) return;
      setActionErrorKey(null);
      if (port !== undefined) setOverrides((o) => ({ ...o, port: String(port) }));
      if (startupTimeoutMinutes !== undefined) {
        setOverrides((o) => ({ ...o, startupTimeoutMinutes: String(startupTimeoutMinutes) }));
      }
      try {
        const retried = await retryDeployment(deployment.id, {
          port: port ?? (overrides.port ? Number(overrides.port) : undefined),
          served_model_name: overrides.servedModelName || undefined,
          params: buildParams(),
          extra_args: overrides.extraArgs,
          startup_timeout_minutes: startupTimeoutMinutes ?? startupTimeout,
          image_tag: imageTag,
          env,
        });
        setDeployGen((g) => g + 1);
        setDeployment(retried);
      } catch (error) {
        setActionErrorKey(keyOf(error));
      }
    },
    [submittable, deployment, overrides, buildParams, startupTimeout, imageTag, env],
  );

  const applyConfig = useCallback(async () => {
    if (!deployment || !submittable) return;
    setActionErrorKey(null);
    try {
      const updated = await updateDeploymentConfig(deployment.id, {
        port: overrides.port ? Number(overrides.port) : undefined,
        served_model_name: overrides.servedModelName || undefined,
        params: buildParams(),
        extra_args: overrides.extraArgs,
        startup_timeout_minutes: startupTimeout,
        image_tag: imageTag,
        env,
      });
      setBaseline(overrides);
      setDeployGen((g) => g + 1);
      setDeployment(updated);
    } catch (error) {
      setActionErrorKey(keyOf(error));
    }
  }, [submittable, deployment, overrides, buildParams, startupTimeout, imageTag, env]);

  const cancel = useCallback(async () => {
    if (!deployment) return;
    setActionErrorKey(null);
    try {
      setDeployment(await cancelDeployment(deployment.id));
    } catch (error) {
      setActionErrorKey(keyOf(error));
    }
  }, [deployment]);

  const clearActionError = useCallback(() => setActionErrorKey(null), []);

  const { refetch: refetchRecipe } = recipeQuery;
  const reload = useCallback(() => {
    void refetchRecipe();
  }, [refetchRecipe]);

  const actions = useMemo(
    () => ({ setOverrides, start, retry, applyConfig, cancel, clearActionError, reload }),
    [start, retry, applyConfig, cancel, clearActionError, reload],
  );

  const changes = useMemo(
    () =>
      editing && deployment
        ? (Object.keys(baseline) as (keyof OverrideValues)[])
            .filter((field) => overrides[field].trim() !== baseline[field].trim())
            .map((field) => ({ field, from: baseline[field], to: overrides[field] }))
        : [],
    [editing, deployment, baseline, overrides],
  );

  const failureQuery = useQuery({
    queryKey: ["deploymentFailure", deployment?.id ?? null, deployGen],
    queryFn: () => getDeployment(deployment!.id),
    enabled: deployment != null && status === "failed",
  });
  const failureSource = failureQuery.data ?? deployment;

  const recipeMissing = recipeQuery.error instanceof ApiError && recipeQuery.error.status === 404;

  return {
    recipe,
    variant,
    isPending: recipeQuery.isPending,
    isNotFound:
      (recipeQuery.isLoadingError && recipeMissing) || (recipe !== undefined && !variant),
    hasError: recipeQuery.isLoadingError && !recipeMissing,
    canUseModelScope: variant && Boolean(variant.modelscope_id),
    check,
    engineImages: engineImagesQuery.data,
    deployment,
    status,
    canCancel: deployment != null && DEPLOYMENT_CANCELLABLE_STATUSES.includes(status ?? "failed"),
    errorKey: event ? event.error_key : deployment?.error_key ?? null,
    errorParams: event ? event.error_params : deployment?.error_params ?? null,
    failureLog: failureSource?.failure_log ?? null,
    failedAt: failureSource?.failed_at ?? null,
    logs,
    overrides,
    fieldErrors,
    changes,
    defaultMaxModelLen,
    defaultGpuMemoryUtilization,
    args,
    locked:
      !prefilled ||
      (deployment != null &&
        status !== "failed" &&
        status !== "stopped" &&
        !(editing && status === "running")),
    actionErrorKey,
    actions,
  };
}
