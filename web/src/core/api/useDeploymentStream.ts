import { useEffect, useState } from "react";
import type {
  DeploymentEvent,
  DeploymentOut,
  DeploymentStreamEvent,
  LogLine,
} from "./deployments";
import { DEPLOYMENT_STREAM_TERMINAL_STATUSES, deploymentEventsUrl, getDeployment } from "./deployments";

const MAX_LOG_LINES = 500;

type Listener = (evt: DeploymentStreamEvent) => void;
let sharedSource: EventSource | null = null;
let snapshotDelivered = false;
const listeners = new Map<string, Set<Listener>>();

export function subscribeDeploymentEvents(id: string, listener: Listener): () => void {
  let set = listeners.get(id);
  if (!set) {
    set = new Set();
    listeners.set(id, set);
  }
  set.add(listener);
  if (!sharedSource) {
    sharedSource = new EventSource(deploymentEventsUrl());
    snapshotDelivered = false;
    sharedSource.onmessage = (event) => {
      snapshotDelivered = true;
      const parsed = JSON.parse(event.data) as DeploymentStreamEvent;
      listeners.get(parsed.deployment_id)?.forEach((fn) => fn(parsed));
    };
  }
  const boundSet = set;
  return () => {
    if (!boundSet.delete(listener)) return;
    if (boundSet.size === 0) listeners.delete(id);
    if (listeners.size === 0 && sharedSource) {
      sharedSource.close();
      sharedSource = null;
      snapshotDelivered = false;
    }
  };
}

function initialEvent(deployment: DeploymentOut): DeploymentEvent {
  return {
    status: deployment.status,
    error_key: deployment.error_key,
    error_params: deployment.error_params,
    log: null,
  };
}

export function useDeploymentStream(
  deployment: DeploymentOut | null,
  resetKey?: unknown,
): {
  event: DeploymentEvent | null;
  logs: LogLine[];
} {
  const [live, setLive] = useState<DeploymentEvent | null>(
    deployment ? initialEvent(deployment) : null,
  );
  const [logs, setLogs] = useState<LogLine[]>([]);

  useEffect(() => {
    if (!deployment) {
      setLive(null);
      setLogs([]);
      return;
    }
    setLive(initialEvent(deployment));
    if (DEPLOYMENT_STREAM_TERMINAL_STATUSES.includes(deployment.status)) return;

    setLogs([]);
    const missedSnapshot = snapshotDelivered;
    let awaitingFirstEvent = true;
    const unsubscribe = subscribeDeploymentEvents(deployment.id, (parsed) => {
      awaitingFirstEvent = false;
      setLive(parsed);
      if (parsed.log) {
        const line = parsed.log;
        setLogs((prev) => [...prev.slice(-(MAX_LOG_LINES - 1)), line]);
      }
      if (DEPLOYMENT_STREAM_TERMINAL_STATUSES.includes(parsed.status)) {
        unsubscribe();
      }
    });
    if (missedSnapshot) {
      getDeployment(deployment.id).then((latest) => {
        if (!awaitingFirstEvent) return;
        setLive(initialEvent(latest));
        if (DEPLOYMENT_STREAM_TERMINAL_STATUSES.includes(latest.status)) unsubscribe();
      }, () => {});
    }
    return () => {
      awaitingFirstEvent = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deployment?.id, deployment?.status, resetKey]);

  return { event: live, logs };
}
