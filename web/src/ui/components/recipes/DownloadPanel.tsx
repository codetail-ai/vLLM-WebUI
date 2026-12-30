import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { DownloadProgressEvent, FileProgress } from "../../../core/api/models";
import { Button } from "../Button";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

function dotStyle(color: string): CSSProperties {
  return { width: 6, height: 6, borderRadius: 3, background: color, flexShrink: 0 };
}

const sectionLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

const fileRow: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
};

const detailLine: CSSProperties = {
  margin: 0,
  padding: "4px 18px 0",
  fontFamily: mono,
  fontSize: font.caps,
  color: colors.textSecondary,
  wordBreak: "break-word",
};

const MAX_VISIBLE_FILES = 6;

export function DownloadPanel({
  event,
  repoId,
  host,
  speedBps = null,
  etaSeconds = null,
  queuePosition = null,
  onCancel,
}: {
  event: DownloadProgressEvent;
  repoId: string;
  host: string;
  speedBps?: number | null;
  etaSeconds?: number | null;
  queuePosition?: number | null;
  onCancel: () => void | Promise<unknown>;
}) {
  const { t } = useTranslation();
  const formatBytes = (bytes: number): string => {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${bytes} B`;
  };
  const formatDuration = (seconds: number): string => {
    const total = Math.round(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = total % 60;
    if (h > 0) return t("deploy.download.duration.hours", { h, m });
    if (m > 0) return t("deploy.download.duration.minutes", { m, s: sec });
    return t("deploy.download.duration.seconds", { s: sec });
  };
  const percent =
    event.bytes_total > 0 ? Math.round((event.bytes_done / event.bytes_total) * 100) : 0;
  const completedFiles = event.completed_files ?? [];
  const visibleCompleted = completedFiles.slice(-MAX_VISIBLE_FILES);
  const hiddenCount = completedFiles.length - visibleCompleted.length;
  const extraQueued = Math.max(0, (event.pending_count ?? 0) - 1);
  const inProgress = event.status === "pending" || event.status === "downloading";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        flex: 1,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "14px 18px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <span style={sectionLabel}>{t("deploy.download.title")}</span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={dotStyle(colors.warning)} />
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
            {queuePosition !== null
              ? t("deploy.download.queuePosition", { n: queuePosition })
              : t(`deploy.download.status.${event.status}`)}
          </span>
        </div>
      </div>
      {event.status === "failed" && event.fail_reason && (
        <p style={{ margin: 0, padding: "10px 18px 0", fontSize: font.caps, color: colors.danger }}>
          {t(`deploy.download.failReason.${event.fail_reason}`)}
        </p>
      )}
      {event.status === "failed" && event.fail_detail && (
        <p style={detailLine}>{event.fail_detail}</p>
      )}
      {inProgress && event.retrying && (
        <>
          <p style={{ margin: 0, padding: "10px 18px 0", fontSize: font.caps, color: colors.warning }}>
            {t("deploy.download.retrying", { attempt: event.retrying.attempt })}
          </p>
          <p style={detailLine}>{event.retrying.last_error}</p>
        </>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24, flex: 1 }}>
        <div style={fileRow}>
          <span style={{ fontFamily: mono, fontSize: font.body, color: colors.textPrimary }}>{repoId}</span>
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>{host}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
          <span style={{ fontSize: font.display, letterSpacing: "-1.12px", color: colors.textPrimary }}>
            {percent}%
          </span>
          <span style={{ fontFamily: mono, fontSize: font.body, color: colors.textSecondary }}>
            {formatBytes(event.bytes_done)} / {formatBytes(event.bytes_total)}
          </span>
        </div>
        {inProgress && speedBps !== null && (
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
            {etaSeconds !== null
              ? t("deploy.download.speedEta", {
                  speed: formatBytes(speedBps),
                  eta: formatDuration(etaSeconds),
                })
              : t("deploy.download.speed", { speed: formatBytes(speedBps) })}
          </span>
        )}
        <div style={{ height: 6, borderRadius: 999, background: colors.bgHover }}>
          <div style={{ height: 6, borderRadius: 999, background: colors.warn, width: `${percent}%` }} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <span style={sectionLabel}>{t("deploy.download.files")}</span>
          {hiddenCount > 0 && (
            <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
              {t("deploy.download.moreDone", { n: hiddenCount })}
            </span>
          )}
          {visibleCompleted.map((file: FileProgress) => (
            <div key={file.name} style={fileRow}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={dotStyle(colors.success)} />
                <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                  {file.name}
                </span>
              </div>
              <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                {formatBytes(file.size)}
              </span>
            </div>
          ))}
          {event.current_file && (
            <div style={fileRow}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={dotStyle(colors.warning)} />
                <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textPrimary }}>
                  {event.current_file.name}
                </span>
              </div>
              <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textPrimary }}>
                {formatBytes(event.current_file.size)}
              </span>
            </div>
          )}
          {extraQueued > 0 && (
            <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
              {t("deploy.download.moreQueued", { n: extraQueued })}
            </span>
          )}
        </div>
        <div style={{ flex: 1 }} />
        {inProgress && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary }}>
              {t("deploy.download.note")}
            </span>
            <Button
              variant="danger"
              loadingText={t("common.loading.canceling")}
              onClick={onCancel}
            >
              {t("deploy.download.cancel")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
