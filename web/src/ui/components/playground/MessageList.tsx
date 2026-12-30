import { useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { Turn } from "../../../core/hooks/usePlaygroundSession";
import { Button } from "../Button";
import { colors, font, mono, radius } from "../../theme";

const KEYFRAMES_ID = "typing-dots-keyframes";

if (typeof document !== "undefined" && !document.getElementById(KEYFRAMES_ID)) {
  const style = document.createElement("style");
  style.id = KEYFRAMES_ID;
  style.textContent =
    "@keyframes typing-dot { 0%, 60%, 100% { opacity: 0.25; } 30% { opacity: 1; } }";
  document.head.appendChild(style);
}

function TypingDots() {
  return (
    <span data-testid="typing-dots" style={{ display: "inline-flex", gap: 4, padding: "5px 0" }}>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: colors.textSecondary,
            animation: `typing-dot 1.2s ease-in-out ${i * 0.2}s infinite`,
          }}
        />
      ))}
    </span>
  );
}

const statLine: CSSProperties = {
  fontFamily: mono,
  fontSize: font.caps,
  letterSpacing: "0.4px",
  color: colors.textSecondary,
};

function StatsLine({ turn }: { turn: Turn }) {
  const { t } = useTranslation();
  if (turn.streaming) {
    return (
      <span style={{ ...statLine, display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 5, height: 5, borderRadius: "50%", background: colors.success }} />
        {t("playground.chat.streaming", { speed: turn.streamSpeed ?? 0 })}
      </span>
    );
  }
  if (!turn.stats) return null;
  const { ttftMs, tokens, speed, seconds } = turn.stats;
  const parts = [
    ttftMs != null && t("playground.chat.ttft", { ms: Math.round(ttftMs) }),
    speed != null && t("playground.chat.rate", { speed }),
    tokens != null && t("playground.chat.tokens", { count: tokens }),
  ].filter(Boolean);
  if (parts.length === 0) parts.push(t("playground.chat.seconds", { seconds: seconds.toFixed(1) }));
  return (
    <span style={statLine}>
      {parts.join(" · ")}
      {turn.interrupted && (
        <span style={{ color: colors.danger, marginLeft: 10 }}>
          {t("playground.chat.interrupted")}
        </span>
      )}
      {turn.interrupted && turn.errorDetail && (
        <span style={{ display: "block", marginTop: 6, color: colors.danger, wordBreak: "break-word" }}>
          {turn.errorDetail}
        </span>
      )}
      {turn.stopped && (
        <span style={{ color: colors.textSecondary, marginLeft: 10 }}>
          {t("playground.chat.stopped")}
        </span>
      )}
    </span>
  );
}

function ReasoningBlock({ turn }: { turn: Turn }) {
  const { t } = useTranslation();
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? !turn.content;
  const title =
    turn.reasoningMs != null && turn.content
      ? t("playground.chat.thoughtFor", { seconds: (turn.reasoningMs / 1000).toFixed(1) })
      : turn.streaming && !turn.content
        ? t("playground.chat.thinkingNow")
        : t("playground.chat.thinking");
  return (
    <details
      open={open}
      onToggle={(e) => {
        if (e.currentTarget.open !== open) setUserOpen(e.currentTarget.open);
      }}
    >
      <summary style={{ ...statLine, cursor: "pointer" }}>{title}</summary>
      <div
        style={{
          marginTop: 8,
          paddingLeft: 12,
          borderLeft: `2px solid ${colors.border}`,
          fontSize: font.body,
          lineHeight: 1.6,
          color: colors.textSecondary,
          whiteSpace: "pre-wrap",
        }}
      >
        {turn.reasoning}
      </div>
    </details>
  );
}

function CutOffHint({ turn }: { turn: Turn }) {
  const { t } = useTranslation();
  const key = turn.content
    ? "playground.chat.answerCutOff"
    : turn.maxTokensCustom
      ? "playground.chat.reasoningCutOff"
      : "playground.chat.reasoningCutOffContext";
  return (
    <div style={{ fontSize: font.body, lineHeight: 1.6, color: colors.textSecondary }}>{t(key)}</div>
  );
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="ghost" onClick={onRetry} style={{ alignSelf: "flex-start" }}>
      {t("playground.chat.retry")}
    </Button>
  );
}

export function MessageList({ turns, onRetry }: { turns: Turn[]; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {turns.map((turn, i) => {
        const retry = onRetry && i === turns.length - 1 ? <RetryButton onRetry={onRetry} /> : null;
        return turn.errorKey ? (
          <div
            key={i}
            style={{
              alignSelf: "flex-start",
              maxWidth: 600,
              padding: "12px 16px",
              background: colors.dangerBg,
              border: `1px solid ${colors.danger}`,
              borderRadius: radius.btn,
              fontSize: font.body,
              color: colors.danger,
            }}
          >
            {t(`errors.${turn.errorKey}`, { defaultValue: t("errors.unknown") })}
            {turn.errorDetail && (
              <div style={{ marginTop: 6, fontFamily: mono, fontSize: font.caps, wordBreak: "break-word" }}>
                {turn.errorDetail}
              </div>
            )}
            {retry && <div style={{ marginTop: 10 }}>{retry}</div>}
          </div>
        ) : turn.role === "user" ? (
          <div
            key={i}
            style={{
              alignSelf: "flex-end",
              maxWidth: 460,
              padding: "12px 16px",
              background: colors.accent,
              borderRadius: radius.card,
              fontSize: font.body,
              lineHeight: 1.55,
              color: colors.textOnDark,
              whiteSpace: "pre-wrap",
            }}
          >
            {turn.images && turn.images.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: turn.content ? 8 : 0 }}>
                {turn.images.map((img, j) => (
                  <img
                    key={j}
                    src={img.dataUrl}
                    alt={img.name}
                    width={64}
                    height={64}
                    style={{ objectFit: "cover", borderRadius: radius.btn }}
                  />
                ))}
              </div>
            )}
            {turn.content}
          </div>
        ) : (
          <div
            key={i}
            style={{
              alignSelf: "flex-start",
              maxWidth: 600,
              boxSizing: "border-box",
              background: colors.cardAlt,
              border: `1px solid ${colors.border}`,
              borderRadius: radius.card,
              padding: "14px 18px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {turn.reasoning && <ReasoningBlock turn={turn} />}
            {turn.streaming && !turn.content ? (
              !turn.reasoning && <TypingDots />
            ) : turn.reasoning && !turn.content ? null : (
              <div
                style={{
                  fontSize: font.body,
                  lineHeight: 1.6,
                  color: colors.textPrimary,
                  whiteSpace: "pre-wrap",
                }}
              >
                {turn.content}
              </div>
            )}
            {turn.finishReason === "length" && !turn.interrupted && <CutOffHint turn={turn} />}
            <StatsLine turn={turn} />
            {retry}
          </div>
        );
      })}
    </div>
  );
}
