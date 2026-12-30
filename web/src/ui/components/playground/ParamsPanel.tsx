import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { CUSTOM_STARTS } from "../../../core/hooks/usePlaygroundSession";
import type { Sampling, SamplingKey } from "../../../core/hooks/usePlaygroundSession";
import { Button } from "../Button";
import { Switch } from "../Switch";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

const eyebrowStyle: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

const sliderLabelStyle: CSSProperties = {
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 500,
  color: colors.textSecondary,
};

const valueStyle: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textPrimary };

const SLIDERS: {
  key: SamplingKey;
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}[] = [
  { key: "temperature", id: "pg-temperature", label: "playground.params.temperature", min: 0, max: 2, step: 0.1, format: (v) => v.toFixed(1) },
  { key: "topP", id: "pg-top-p", label: "playground.params.topP", min: 0.05, max: 1, step: 0.05, format: (v) => v.toFixed(2) },
  { key: "maxTokens", id: "pg-max-tokens", label: "playground.params.maxTokens", min: 1, max: 4096, step: 1, format: String },
];

export function ParamsPanel({
  systemPrompt,
  onSystemPrompt,
  promptChanged = false,
  sampling,
  onSampling,
  onReset,
  stream,
  onStream,
}: {
  systemPrompt: string;
  onSystemPrompt: (value: string) => void;
  promptChanged?: boolean;
  sampling: Sampling;
  onSampling: (key: SamplingKey, value: number | null) => void;
  onReset: () => void;
  stream: boolean;
  onStream: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <aside
      style={{
        width: 320,
        flexShrink: 0,
        boxSizing: "border-box",
        background: colors.bgMain,
        padding: 24,
        display: "flex",
        flexDirection: "column",
        gap: 20,
        overflowY: "auto",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label style={eyebrowStyle} htmlFor="pg-system-prompt">
          {t("playground.params.systemPrompt")}
        </label>
        <textarea
          id="pg-system-prompt"
          value={systemPrompt}
          onChange={(e) => onSystemPrompt(e.target.value)}
          rows={4}
          aria-describedby={promptChanged ? "pg-system-prompt-hint" : undefined}
          style={{
            background: colors.bgSidebar,
            border: `1px solid ${colors.border}`,
            borderRadius: radius.btn,
            color: colors.textPrimary,
            fontFamily: sans,
            fontSize: font.body,
            lineHeight: 1.5,
            padding: 12,
            resize: "vertical",
          }}
        />
        {promptChanged && (
          <span
            id="pg-system-prompt-hint"
            style={{ fontFamily: sans, fontSize: font.caps, color: colors.warning }}
          >
            {t("playground.params.promptChanged")}
          </span>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={eyebrowStyle}>{t("playground.params.parameters")}</span>
          <Button variant="ghost" onClick={onReset} style={{ padding: "4px 10px" }}>
            {t("playground.params.reset")}
          </Button>
        </span>
        {SLIDERS.map((s) => {
          const value = sampling[s.key];
          const custom = value !== null;
          return (
            <div key={s.key} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ ...sliderLabelStyle, flex: 1 }} htmlFor={s.id}>
                  {t(s.label)}
                </label>
                <span style={custom ? valueStyle : { ...valueStyle, color: colors.textSecondary }}>
                  {custom ? s.format(value) : t("playground.params.modelDefault")}
                </span>
                <Switch
                  checked={custom}
                  onChange={(on) => onSampling(s.key, on ? CUSTOM_STARTS[s.key] : null)}
                  label={`${t("playground.params.customize")} ${t(s.label)}`}
                />
              </span>
              <input
                id={s.id}
                type="range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={value ?? CUSTOM_STARTS[s.key]}
                disabled={!custom}
                onChange={(e) => onSampling(s.key, Number(e.target.value))}
                style={{ accentColor: colors.accent }}
              />
            </div>
          );
        })}
      </div>
      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ ...sliderLabelStyle, flex: 1 }}>{t("playground.params.stream")}</span>
        <Switch checked={stream} onChange={onStream} label={t("playground.params.stream")} />
      </span>
    </aside>
  );
}
