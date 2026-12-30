import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useRecipeDetail } from "../../../core/hooks/useRecipeDetail";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";

const sectionLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};

const monoLine: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textSecondary };

const argsValue: CSSProperties = { ...monoLine, overflowWrap: "anywhere" };

const cellStyle: CSSProperties = {
  ...monoLine,
  textAlign: "left",
  padding: "6px 16px 6px 0",
  borderBottom: `1px solid ${colors.border}`,
};

export function RecipeDetail({ recipeId, hardwareOk }: { recipeId: string; hardwareOk: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { isPending, isError, detail, variants } = useRecipeDetail(recipeId);

  if (isPending) return <p style={monoLine}>{t("recipes.detail.loading")}</p>;
  if (isError || !detail) {
    return <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>{t("recipes.detail.error")}</p>;
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={sectionLabel}>{t("recipes.detail.arguments")}</span>
        <span style={argsValue}>{detail.base_args.length > 0 ? detail.base_args.join(" ") : "—"}</span>
      </div>
      {Object.keys(detail.features).length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={sectionLabel}>{t("recipes.detail.features")}</span>
          {Object.entries(detail.features).map(([name, feature]) => (
            <div key={name} style={{ display: "flex", gap: 12, alignItems: "baseline" }}>
              <span style={{ ...monoLine, color: colors.textPrimary, minWidth: 130 }}>{name}</span>
              <span style={argsValue}>{feature.args.join(" ")}</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={sectionLabel}>{t("recipes.detail.variants")}</span>
        <table style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ ...cellStyle, color: colors.textSecondary }}>{t("recipes.detail.variant")}</th>
              <th style={{ ...cellStyle, color: colors.textSecondary }}>{t("recipes.detail.precision")}</th>
              <th style={{ ...cellStyle, color: colors.textSecondary }}>{t("recipes.detail.vram")}</th>
              {hardwareOk && (
                <th style={{ ...cellStyle, color: colors.textSecondary }}>{t("recipes.detail.fits")}</th>
              )}
              <th style={cellStyle} />
            </tr>
          </thead>
          <tbody>
            {variants.map((variant) => {
              const fits = variant.fits;
              const disabled = hardwareOk && fits === false;
              return (
                <tr key={variant.name}>
                  <td style={{ ...cellStyle, color: colors.textPrimary }}>{variant.name}</td>
                  <td style={cellStyle}>{variant.precision}</td>
                  <td style={cellStyle}>
                    {variant.vram_minimum_gb > 0
                      ? t("recipes.card.vramValue", { gb: variant.vram_minimum_gb })
                      : "—"}
                  </td>
                  {hardwareOk && (
                    <td style={{ ...cellStyle, color: fits ? colors.success : colors.textSecondary }}>
                      {fits ? "✓" : "✗"}
                    </td>
                  )}
                  <td style={cellStyle}>
                    <button
                      onClick={() =>
                        navigate(
                          `/deploy?recipe=${encodeURIComponent(recipeId)}&variant=${encodeURIComponent(variant.name)}`,
                        )
                      }
                      disabled={disabled}
                      style={{
                        padding: "6px 12px",
                        background: disabled ? "transparent" : colors.accent,
                        border: disabled ? `1px solid ${colors.border}` : "none",
                        borderRadius: radius.btn,
                        color: disabled ? colors.textSoft : colors.textOnDark,
                        fontFamily: sans,
                        fontSize: font.caps,
                        fontWeight: 500,
                        cursor: disabled ? "not-allowed" : "pointer",
                      }}
                    >
                      {t("recipes.detail.deploy")}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {detail.source_url && (
        <a
          href={detail.source_url}
          target="_blank"
          rel="noreferrer"
          style={{ color: colors.textSecondary, fontFamily: sans, fontSize: font.body }}
        >
          {t(detail.custom ? "recipes.detail.sourceCustom" : "recipes.detail.source")} ↗
        </a>
      )}
    </div>
  );
}
