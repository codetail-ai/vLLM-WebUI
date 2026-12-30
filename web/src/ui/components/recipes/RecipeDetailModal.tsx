import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { RecipeListItem } from "../../../core/api/recipes";
import { minVramGb } from "../../../core/api/recipes";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";
import { Modal } from "../Modal";
import { DeleteCustomModelButton } from "./DeleteCustomModelButton";
import { RecipeDetail } from "./RecipeDetail";

const specLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};
const specValue: CSSProperties = { fontFamily: mono, fontSize: font.body, color: colors.textPrimary };
const quantChip: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textPrimary };

function Spec({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      <span style={specLabel}>{label}</span>
      {children}
    </div>
  );
}

export function RecipeDetailModal({
  recipe,
  hardwareOk,
  onClose,
}: {
  recipe: RecipeListItem | null;
  hardwareOk: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const compat = recipe?.compatibility;
  const precisions = recipe ? [...new Set(recipe.variants.map((v) => v.precision))] : [];

  return (
    <Modal
      open={recipe !== null}
      onClose={onClose}
      title={recipe?.title ?? ""}
      width={720}
    >
      {recipe && compat && (
        <>
          <div
            style={{
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              padding: 24,
              borderBottom: `1px solid ${colors.border}`,
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 16 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, flex: 1 }}>
                <span
                  style={{ fontFamily: sans, fontWeight: 600, fontSize: font.title, color: colors.textPrimary }}
                >
                  {recipe.title}
                </span>
                <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
                  {recipe.hf_id}
                </span>
              </div>
              <button
                onClick={onClose}
                aria-label={t("recipes.detail.close")}
                style={{
                  flexShrink: 0,
                  width: 28,
                  height: 28,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "transparent",
                  border: "none",
                  borderRadius: radius.btn,
                  color: colors.textSecondary,
                  fontSize: font.title,
                  lineHeight: 1,
                  cursor: "pointer",
                }}
              >
                ✕
              </button>
            </div>
            <div style={{ display: "flex", gap: 28, alignItems: "flex-end" }}>
              <Spec label={t("recipes.card.params")}>
                <span style={specValue}>{recipe.parameter_count || "—"}</span>
              </Spec>
              <Spec label={t("recipes.card.quant")}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {precisions.map((p) => (
                    <span key={p} style={quantChip}>
                      {p}
                    </span>
                  ))}
                </div>
              </Spec>
              <Spec label={t("recipes.card.minVram")}>
                <span style={specValue}>
                  {minVramGb(recipe.variants) > 0
                    ? t("recipes.card.vramValue", { gb: minVramGb(recipe.variants) })
                    : "—"}
                </span>
              </Spec>
              <div style={{ marginLeft: "auto" }}>
                {compat.status === "compatible" ? (
                  <span
                    title={t("recipes.badge.vramHint")}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      fontFamily: sans,
                      fontSize: font.caps,
                      fontWeight: 500,
                      color: colors.success,
                    }}
                  >
                    <span
                      style={{ width: 6, height: 6, borderRadius: 999, background: colors.success }}
                    />
                    {t("recipes.badge.compatible")}
                  </span>
                ) : compat.status === "incompatible" ? (
                  <span
                    title={t("recipes.badge.vramHint")}
                    style={{ fontFamily: sans, fontSize: font.caps, fontWeight: 500, color: colors.textSecondary }}
                  >
                    {t("recipes.badge.incompatible")}
                  </span>
                ) : null}
              </div>
            </div>
            {compat.status === "incompatible" && compat.reason_key && (
              <p style={{ margin: 0, fontSize: font.body, color: colors.textSecondary }}>
                {t(compat.reason_key, { ...(compat.reason_params ?? {}) })}
              </p>
            )}
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: 24, minHeight: 120 }}>
            <RecipeDetail recipeId={recipe.id} hardwareOk={hardwareOk} />
          </div>
          {recipe.custom && (
            <div
              style={{
                flexShrink: 0,
                display: "flex",
                justifyContent: "flex-end",
                padding: "16px 24px",
                borderTop: `1px solid ${colors.border}`,
              }}
            >
              <DeleteCustomModelButton recipeId={recipe.id} name={recipe.title} onDeleted={onClose} />
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
