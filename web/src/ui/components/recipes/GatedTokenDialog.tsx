import type { CSSProperties } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../Button";
import { Modal } from "../Modal";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

const fieldLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

const eyebrowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

const stepStyle: CSSProperties = { display: "flex", alignItems: "center", gap: 12 };
const stepNumberStyle: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textSecondary };
const stepTextStyle: CSSProperties = { fontFamily: sans, fontSize: font.body, color: colors.textPrimary };

export function GatedTokenDialog({
  open,
  modelId,
  submitting,
  errorMessage,
  onClose,
  onSubmit,
}: {
  open: boolean;
  modelId: string;
  submitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (token: string) => void;
}) {
  const { t } = useTranslation();
  const [token, setToken] = useState("");
  const steps = [t("recipes.gated.step1"), t("recipes.gated.step2"), t("recipes.gated.step3")];
  return (
    <Modal open={open} onClose={onClose} title={t("recipes.gated.title")} width={480}>
      <div
        style={{
          padding: 28,
          display: "flex",
          flexDirection: "column",
          gap: 18,
        }}
      >
        <span style={eyebrowStyle}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: colors.warning }} />
          {t("recipes.gated.eyebrow")}
        </span>
        <h2 style={{ margin: 0, fontWeight: 600, fontSize: font.title, color: colors.textPrimary }}>
          {t("recipes.gated.title")}
        </h2>
        <p style={{ margin: 0, fontSize: font.body, color: colors.textSecondary, lineHeight: 1.5 }}>
          {t("recipes.gated.body", { modelId })}
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {steps.map((step, i) => (
            <div key={step} style={stepStyle}>
              <span style={stepNumberStyle}>{i + 1}</span>
              <span style={stepTextStyle}>{step}</span>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label style={fieldLabel} htmlFor="hf-token">
            {t("recipes.gated.tokenLabel")}
          </label>
          <input
            id="hf-token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="hf_…"
            autoComplete="off"
            style={{
              boxSizing: "border-box",
              width: "100%",
              padding: "10px 14px",
              background: colors.bgSidebar,
              color: colors.textPrimary,
              border: `1px solid ${colors.border}`,
              borderRadius: radius.btn,
              fontFamily: mono,
              fontSize: font.body,
              outline: "none",
            }}
          />
        </div>
        <p style={{ margin: 0, fontSize: font.caps, color: colors.textSecondary }}>{t("recipes.gated.note")}</p>
        {errorMessage && <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{errorMessage}</p>}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <a
            href={`https://huggingface.co/${modelId}`}
            target="_blank"
            rel="noreferrer"
            style={{ fontFamily: sans, fontSize: font.body, color: colors.textSecondary }}
          >
            {t("recipes.gated.openModelPage")} ↗
          </a>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              onClick={onClose}
              style={{
                padding: "9px 16px",
                background: "transparent",
                border: `1px solid ${colors.borderStrong}`,
                borderRadius: radius.btn,
                color: colors.textPrimary,
                fontFamily: sans,
                fontSize: font.body,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              {t("recipes.gated.cancel")}
            </button>
            <Button
              variant="primary"
              loading={submitting}
              disabled={token.length === 0}
              loadingText={t("recipes.gated.saving")}
              onClick={() => onSubmit(token)}
            >
              {t("recipes.gated.save")}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
