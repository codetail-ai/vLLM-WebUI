import { useEffect, useState } from "react";
import type { DeploymentStatus, LogLine } from "./deployments";
import { containerLogStreamUrl } from "./deployments";

const MAX_LOG_LINES = 500;

export function useContainerLogStream(
  deploymentId: string | null,
  status?: DeploymentStatus,
): LogLine[] {
  const [logs, setLogs] = useState<LogLine[]>([]);

  useEffect(() => {
    setLogs([]);
    if (!deploymentId) return;
    const source = new EventSource(containerLogStreamUrl(deploymentId));
    source.onmessage = (event) => {
      const line = JSON.parse(event.data) as LogLine;
      setLogs((prev) => [...prev.slice(-(MAX_LOG_LINES - 1)), line]);
    };
    source.onerror = () => source.close();
    return () => source.close();
  }, [deploymentId, status]);

  return logs;
}
