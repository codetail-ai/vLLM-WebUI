import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEPLOYMENT_TRANSITIONAL_STATUSES,
  cancelDeployment,
  deleteDeployment,
  retryDeployment,
  startDeployment,
  stopDeployment,
  type DeploymentEventStatus,
  type DeploymentOut,
  type DeploymentStatus,
  type LogLine,
} from "../api/deployments";
import { ApiError } from "../api/http";
import { useContainerLogStream } from "../api/useContainerLogStream";
import { useDeploymentStream } from "../api/useDeploymentStream";

export interface DeploymentRowState {
  status: DeploymentStatus;
  errorKey: string | null;
  errorParams: DeploymentOut["error_params"];
  busy: boolean;
  actionErrorKey: string | null;
  showLogs: boolean;
  logs: LogLine[];
  confirmingDelete: boolean;
  deleteRequiresName: boolean;
  actions: {
    start: () => Promise<void>;
    stop: () => Promise<void>;
    cancel: () => Promise<void>;
    retry: () => Promise<void>;
    rollback: () => Promise<void>;
    toggleLogs: () => void;
    openDelete: () => void;
    closeDelete: () => void;
    confirmDelete: () => Promise<void>;
  };
}

export function useDeploymentRow(
  deployment: DeploymentOut,
  onChanged: () => void,
  onDeleted?: () => void,
): DeploymentRowState {
  const { event } = useDeploymentStream(
    deployment,
    JSON.stringify([deployment.error_key, deployment.error_params]),
  );
  const live = event ? event.status : deployment.status;
  const status: DeploymentStatus = live === "deleted" ? deployment.status : live;
  const errorKey = event ? event.error_key : deployment.error_key;
  const errorParams = event ? event.error_params : deployment.error_params;
  const [busy, setBusy] = useState(false);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const logs = useContainerLogStream(showLogs ? deployment.id : null, status);

  const lastSeen = useRef<DeploymentEventStatus>(deployment.status);
  useEffect(() => {
    if (live === lastSeen.current) return;
    lastSeen.current = live;
    const stillMoving = live !== "deleted" && DEPLOYMENT_TRANSITIONAL_STATUSES.includes(live);
    if (!stillMoving) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      setActionErrorKey(null);
      try {
        await fn();
        onChanged();
      } catch (err) {
        setActionErrorKey(err instanceof ApiError ? err.key : "unknown");
      } finally {
        setBusy(false);
      }
    },
    [onChanged],
  );

  const id = deployment.id;
  const deleteRequiresName = status === "running";
  const actions = useMemo(
    () => ({
      start: () => run(() => startDeployment(id)),
      stop: () => run(() => stopDeployment(id)),
      cancel: () => run(() => cancelDeployment(id)),
      retry: () => run(() => retryDeployment(id, {})),
      rollback: () => run(() => retryDeployment(id, { restore_last_good: true })),
      toggleLogs: () => setShowLogs((v) => !v),
      openDelete: () => setConfirmingDelete(true),
      closeDelete: () => setConfirmingDelete(false),
      confirmDelete: () =>
        run(async () => {
          try {
            await deleteDeployment(id);
            setConfirmingDelete(false);
            onDeleted?.();
          } catch (err) {
            if (!deleteRequiresName) setConfirmingDelete(false);
            throw err;
          }
        }),
    }),
    [id, run, deleteRequiresName, onDeleted],
  );

  return {
    status,
    errorKey,
    errorParams,
    busy,
    actionErrorKey,
    showLogs,
    logs,
    confirmingDelete,
    deleteRequiresName,
    actions,
  };
}
