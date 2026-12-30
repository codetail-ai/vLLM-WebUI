import { useEffect, useState } from "react";
import type { DownloadOut, DownloadProgressEvent, DownloadStatus } from "./models";
import { downloadStreamUrl } from "./models";

const TERMINAL_STATUSES: DownloadStatus[] = ["completed", "failed", "canceled", "awaiting_token"];

function initialEvent(download: DownloadOut): DownloadProgressEvent {
  return {
    status: download.status,
    bytes_done: download.bytes_done,
    bytes_total: download.bytes_total,
    fail_reason: download.fail_reason,
    fail_detail: download.fail_detail,
    queue_position: download.queue_position,
  };
}

export function useDownloadStream(
  download: DownloadOut | null,
  resetKey?: unknown,
): DownloadProgressEvent | null {
  const [live, setLive] = useState<DownloadProgressEvent | null>(
    download ? initialEvent(download) : null,
  );

  useEffect(() => {
    if (!download) {
      setLive(null);
      return;
    }
    setLive(initialEvent(download));
    if (TERMINAL_STATUSES.includes(download.status)) return;

    const source = new EventSource(downloadStreamUrl(download.id));
    source.onmessage = (event) => {
      const parsed = JSON.parse(event.data) as DownloadProgressEvent;
      setLive(parsed);
      if (TERMINAL_STATUSES.includes(parsed.status)) {
        source.close();
      }
    };
    return () => source.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [download?.id, download?.status, resetKey]);

  return live;
}
