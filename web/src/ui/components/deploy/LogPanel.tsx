import { useEffect, useRef, useState, type CSSProperties, type UIEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DeploymentStatus, LogLine } from "../../../core/api/deployments";
import { useCopyFeedback } from "../../lib/useCopyFeedback";
import { colors, font, mono, radius, sans } from "../../theme";

const STREAMING_STATUSES: (DeploymentStatus | undefined)[] = [
  "pending", "pulling_image", "starting_container", "checking_health",
];

function badge(status: DeploymentStatus | undefined): { color: string; key: string } {
  if (STREAMING_STATUSES.includes(status)) return { color: colors.warning, key: "streaming" };
  if (status === "running") return { color: colors.success, key: "running" };
  if (status === "failed") return { color: colors.danger, key: "failed" };
  if (status === "stopping") return { color: colors.warning, key: "stopping" };
  return { color: colors.textSecondary, key: "stopped" };
}

function formatTs(ts: number): string {
  return new Date(ts * 1000).toTimeString().slice(0, 8);
}

const FOLLOW_THRESHOLD_PX = 24;

function toolButton(disabled: boolean, borderColor: string = colors.borderStrong, color: string = colors.textPrimary): CSSProperties {
  return {
    padding: "4px 10px",
    background: "transparent",
    border: `1px solid ${borderColor}`,
    borderRadius: radius.btn,
    color,
    fontFamily: sans,
    fontSize: font.caps,
    fontWeight: 500,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
  };
}

export function LogPanel({
  logs,
  status,
  downloadName = "container.log",
}: {
  logs: LogLine[];
  status: DeploymentStatus | undefined;
  downloadName?: string;
}) {
  const { t } = useTranslation();
  const bottomRef = useRef<HTMLDivElement>(null);
  const { copiedId, copy } = useCopyFeedback();
  const copied = copiedId === "log";
  const { color, key } = badge(status);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    if (!follow) return;
    if (bottomRef.current && typeof bottomRef.current.scrollIntoView === "function") {
      bottomRef.current.scrollIntoView({ block: "end" });
    }
  }, [logs, follow]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    setFollow(el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD_PX);
  };

  const download = () => {
    const blob = new Blob([logs.map((l) => l.line).join("\n") + "\n"], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = downloadName;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 240,
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "13px 20px",
          background: colors.cardAlt,
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <span style={{ fontFamily: sans, fontSize: font.caps, fontWeight: 600, letterSpacing: 0.4, color: colors.textSecondary }}>
          {t("deploy.log.title")}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 6, height: 6, borderRadius: 999, background: color }} />
            <span style={{ fontFamily: sans, fontSize: font.caps, fontWeight: 500, color }}>
              {t(`deploy.log.${key}`)}
            </span>
          </span>
          {!follow && (
            <button onClick={() => setFollow(true)} style={toolButton(false, colors.warning, colors.warning)}>
              {t("deploy.log.resume")}
            </button>
          )}
          <button onClick={download} disabled={logs.length === 0} style={toolButton(logs.length === 0)}>
            {t("deploy.log.download")}
          </button>
          <button
            onClick={() => copy("log", logs.map((l) => l.line).join("\n"))}
            disabled={logs.length === 0}
            style={toolButton(
              logs.length === 0,
              copied ? colors.success : colors.borderStrong,
              copied ? colors.success : colors.textPrimary,
            )}
          >
            {t(copied ? "deploy.log.copied" : "deploy.log.copy")}
          </button>
        </span>
      </div>
      <div
        tabIndex={0}
        onScroll={onScroll}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          padding: 20,
          overflowY: "auto",
          flex: 1,
          background: colors.bgDeep,
        }}
      >
        {logs.length === 0 ? (
          <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textOnDeepMuted }}>
            {t("deploy.log.empty")}
          </span>
        ) : (
          logs.map((log, index) => (
            <div key={`${log.ts}-${index}`} style={{ display: "flex", gap: 14 }}>
              <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textOnDeepMuted, flexShrink: 0 }}>
                {formatTs(log.ts)}
              </span>
              <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textOnDeep }}>{log.line}</span>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
