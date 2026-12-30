import type { CSSProperties } from "react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../Button";
import { useCopyFeedback } from "../../lib/useCopyFeedback";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

const rowLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

const valueStyle: CSSProperties = {
  fontFamily: mono,
  fontSize: font.caps,
  color: colors.textPrimary,
  wordBreak: "break-all",
};

const smallButton: CSSProperties = {
  padding: "6px 10px",
  background: "transparent",
  border: `1px solid ${colors.borderStrong}`,
  borderRadius: radius.btn,
  color: colors.textPrimary,
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 500,
  cursor: "pointer",
  flexShrink: 0,
};

const dangerSmallButton: CSSProperties = {
  ...smallButton,
  borderColor: colors.danger,
  color: colors.danger,
};

const copiedSmallButton: CSSProperties = {
  ...smallButton,
  borderColor: colors.success,
  color: colors.success,
};

const deepButton: CSSProperties = {
  padding: "4px 10px",
  background: "transparent",
  border: `1px solid ${colors.textOnDeepMuted}`,
  borderRadius: radius.btn,
  color: colors.textOnDeep,
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 500,
  cursor: "pointer",
  flexShrink: 0,
};

function tabStyle(active: boolean): CSSProperties {
  return {
    padding: "2px 0",
    background: "transparent",
    border: "none",
    borderBottom: `2px solid ${active ? colors.accentSignal : "transparent"}`,
    color: active ? colors.textOnDeep : colors.textOnDeepMuted,
    fontFamily: sans,
    ...capsLabel,
    cursor: "pointer",
  };
}

const toneColor: Record<Tone, string> = {
  accent: colors.accentSignal,
  amber: colors.warn,
};

const KEY_MASK = "••••••••••••";

const SNIPPET_COPY_ARIA = {
  curl: { copy: "deployments.api.aria.copyCurl", copied: "deployments.api.aria.copiedCurl" },
  python: { copy: "deployments.api.aria.copyPython", copied: "deployments.api.aria.copiedPython" },
} as const;

type Tone = "accent" | "amber";
type Segment = { text: string; tone?: Tone };
type SnippetLine = Segment[];

function curlSnippet(baseUrl: string, modelId: string, apiKey: string): SnippetLine[] {
  return [
    [
      { text: "curl ", tone: "amber" },
      { text: `${baseUrl}/chat/completions`, tone: "accent" },
      { text: " \\" },
    ],
    [
      { text: "  -H ", tone: "amber" },
      { text: `"Authorization: Bearer ${apiKey}"`, tone: "accent" },
      { text: " \\" },
    ],
    [
      { text: "  -H ", tone: "amber" },
      { text: '"Content-Type: application/json"', tone: "accent" },
      { text: " \\" },
    ],
    [
      { text: "  -d ", tone: "amber" },
      {
        text: `'{"model": "${modelId}", "messages": [{"role": "user", "content": "Hello"}]}'`,
        tone: "accent",
      },
    ],
  ];
}

function pythonSnippet(baseUrl: string, modelId: string, apiKey: string): SnippetLine[] {
  return [
    [
      { text: "from ", tone: "amber" },
      { text: "openai " },
      { text: "import ", tone: "amber" },
      { text: "OpenAI" },
    ],
    [],
    [
      { text: "client = OpenAI(base_url=" },
      { text: `"${baseUrl}"`, tone: "accent" },
      { text: ", api_key=" },
      { text: `"${apiKey}"`, tone: "accent" },
      { text: ")" },
    ],
    [{ text: "resp = client.chat.completions.create(" }],
    [{ text: "    model=" }, { text: `"${modelId}"`, tone: "accent" }, { text: "," }],
    [
      { text: "    messages=[{" },
      { text: '"role": "user", "content": "Hello"', tone: "accent" },
      { text: "}]," },
    ],
    [{ text: ")" }],
    [{ text: "print(resp.choices[0].message.content)" }],
  ];
}

function snippetText(lines: SnippetLine[]): string {
  return lines.map((segments) => segments.map((segment) => segment.text).join("")).join("\n");
}

export function ApiAccessCard({
  baseUrl,
  modelId,
  apiKey,
  onRegenerate,
}: {
  baseUrl: string;
  modelId: string;
  apiKey: string;
  onRegenerate: () => void | Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { copiedId, copy } = useCopyFeedback();
  const [tab, setTab] = useState<"curl" | "python">("curl");
  const buildSnippet = tab === "curl" ? curlSnippet : pythonSnippet;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        background: colors.cardAlt,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: "20px 22px",
      }}
    >
      <span style={{ ...rowLabel, fontSize: font.caps, color: colors.textPrimary }}>
        {t("deployments.api.title")}
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={rowLabel}>{t("deployments.api.baseUrl")}</span>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span style={valueStyle}>{baseUrl}</span>
          <button
            aria-label={t(
              copiedId === "baseUrl"
                ? "deployments.api.aria.copiedBaseUrl"
                : "deployments.api.aria.copyBaseUrl",
            )}
            onClick={() => copy("baseUrl", baseUrl)}
            style={copiedId === "baseUrl" ? copiedSmallButton : smallButton}
          >
            {t(copiedId === "baseUrl" ? "deployments.api.copied" : "deployments.api.copy")}
          </button>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={rowLabel}>{t("deployments.api.model")}</span>
        <span style={valueStyle}>{modelId}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={rowLabel}>{t("deployments.api.key")}</span>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span style={valueStyle}>{revealed ? apiKey : KEY_MASK}</span>
          <button
            onClick={() => setRevealed((v) => !v)}
            style={smallButton}
          >
            {t(revealed ? "deployments.api.hide" : "deployments.api.show")}
          </button>
          <button
            aria-label={t(
              copiedId === "key"
                ? "deployments.api.aria.copiedKey"
                : "deployments.api.aria.copyKey",
            )}
            onClick={() => copy("key", apiKey)}
            style={copiedId === "key" ? copiedSmallButton : smallButton}
          >
            {t(copiedId === "key" ? "deployments.api.copied" : "deployments.api.copy")}
          </button>
        </div>
      </div>
      <div
        style={{
          minWidth: 0,
          background: colors.bgDeep,
          borderRadius: radius.card,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "10px 16px",
          }}
        >
          <div style={{ display: "flex", gap: 16 }}>
            {(["curl", "python"] as const).map((key) => (
              <button
                key={key}
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
                style={tabStyle(tab === key)}
              >
                {t(`deployments.api.${key}`)}
              </button>
            ))}
          </div>
          <button
            aria-label={t(SNIPPET_COPY_ARIA[tab][copiedId === tab ? "copied" : "copy"])}
            onClick={() => copy(tab, snippetText(buildSnippet(baseUrl, modelId, apiKey)))}
            style={deepButton}
          >
            {t(copiedId === tab ? "deployments.api.copied" : "deployments.api.copy")}
          </button>
        </div>
        <pre
          data-testid="api-snippet"
          tabIndex={0}
          style={{
            margin: 0,
            padding: "0 16px 16px",
            overflowX: "auto",
            fontFamily: mono,
            fontSize: font.caps,
            lineHeight: 1.7,
            color: colors.textOnDeep,
          }}
        >
          {buildSnippet(baseUrl, modelId, revealed ? apiKey : KEY_MASK).map((segments, line) => (
            <Fragment key={line}>
              {line > 0 && "\n"}
              {segments.map((segment, index) => (
                <span key={index} style={segment.tone ? { color: toneColor[segment.tone] } : undefined}>
                  {segment.text}
                </span>
              ))}
            </Fragment>
          ))}
        </pre>
      </div>
      <div style={{ display: "flex" }}>
        <button
          onClick={() => setConfirming(true)}
          style={{ ...dangerSmallButton, marginLeft: "auto" }}
        >
          {t("deployments.api.regenerate")}
        </button>
      </div>
      {confirming && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
            {t("deployments.api.regenerateWarning")}
          </span>
          <div style={{ display: "flex", gap: 10 }}>
            <Button
              variant="dangerSolid"
              style={{ padding: "6px 12px", fontSize: font.caps }}
              onClick={async () => {
                await onRegenerate();
                setConfirming(false);
              }}
            >
              {t("deployments.api.regenerateConfirm")}
            </Button>
            <Button
              variant="ghost"
              style={{ padding: "6px 12px", fontSize: font.caps }}
              onClick={() => setConfirming(false)}
            >
              {t("deployments.api.cancel")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
