import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { RecipeListItem } from "../../../core/api/recipes";
import { formatContext, minVramGb } from "../../../core/api/recipes";
import modelScopeIcon from "../../assets/modelscope.svg";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";
import { CARD_HEIGHT } from "./useGridPageSize";

const singleLine: CSSProperties = {
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  minWidth: 0,
};

const DESCRIPTION_LINE_HEIGHT = 20;

const specLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
  ...singleLine,
};

const specValue: CSSProperties = {
  fontFamily: mono,
  fontSize: font.body,
  color: colors.textPrimary,
  ...singleLine,
};

const quantChip: CSSProperties = {
  fontFamily: mono,
  fontSize: font.caps,
  color: colors.textPrimary,
  whiteSpace: "nowrap",
};

const tagChip: CSSProperties = {
  fontFamily: mono,
  fontSize: font.caps,
  color: colors.textSecondary,
  background: colors.cardAlt,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  padding: "1px 6px",
  whiteSpace: "nowrap",
};

const MAX_QUANT_CHIPS = 3;

function quantChips(variants: RecipeListItem["variants"]): { shown: string[]; overflow: number } {
  const unique = [...new Set(variants.map((v) => v.precision))];
  return {
    shown: unique.slice(0, MAX_QUANT_CHIPS),
    overflow: Math.max(0, unique.length - MAX_QUANT_CHIPS),
  };
}

const primaryButton: CSSProperties = {
  padding: "9px 16px",
  background: colors.accent,
  border: "none",
  borderRadius: radius.btn,
  color: colors.textOnDark,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 500,
  cursor: "pointer",
  boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
};

const QUANT_MIN_WIDTH = 56;

function Spec({ label, children, flex = "none", minWidth = 0 }: {
  label: string;
  children: React.ReactNode;
  flex?: CSSProperties["flex"];
  minWidth?: number;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth, flex }}>
      <span style={specLabel}>{label}</span>
      {children}
    </div>
  );
}

const EMPTY = "—";

export function RecipeCard({
  recipe,
  onOpenDetail,
}: {
  recipe: RecipeListItem;
  onOpenDetail: () => void;
}) {
  const { t } = useTranslation();
  const compat = recipe.compatibility;
  const incompatible = compat.status === "incompatible";
  const chips = quantChips(recipe.variants);
  const vram = minVramGb(recipe.variants);
  const onModelScope = recipe.variants.some((v) => v.modelscope_id !== null);
  const showActive =
    recipe.architecture === "moe" &&
    recipe.active_parameters !== "" &&
    recipe.active_parameters !== recipe.parameter_count;
  const params = !recipe.parameter_count
    ? EMPTY
    : showActive
      ? t("recipes.card.activeParams", { total: recipe.parameter_count, active: recipe.active_parameters })
      : recipe.parameter_count;

  return (
    <article
      data-testid="recipe-card"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 20,
        height: CARD_HEIGHT,
        boxSizing: "border-box",
      }}
    >
      <div
        data-testid="recipe-card-body"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 12,
          opacity: incompatible ? 0.55 : 1,
          filter: incompatible ? "grayscale(1)" : "none",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <h2
              title={recipe.title}
              style={{
                margin: 0,
                fontFamily: sans,
                fontWeight: 600,
                fontSize: font.lg,
                color: colors.textPrimary,
                ...singleLine,
              }}
            >
              {recipe.title}
            </h2>
            {recipe.custom && <span style={{ ...tagChip, flexShrink: 0 }}>{t("recipes.card.customTag")}</span>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <span
              title={recipe.hf_id}
              style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary, ...singleLine }}
            >
              {recipe.hf_id}
            </span>
            {onModelScope && (
              <img
                src={modelScopeIcon}
                alt={t("recipes.card.modelscope")}
                title={t("recipes.card.modelscope")}
                width={14}
                height={14}
                style={{ flexShrink: 0, display: "block" }}
              />
            )}
          </div>
        </div>
        <p
          data-testid="recipe-card-description"
          title={recipe.description}
          style={{
            margin: 0,
            fontFamily: sans,
            fontSize: font.body,
            lineHeight: `${DESCRIPTION_LINE_HEIGHT}px`,
            height: DESCRIPTION_LINE_HEIGHT * 2,
            color: colors.textSecondary,
            overflow: "hidden",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            flexShrink: 0,
          }}
        >
          {recipe.description}
        </p>
        <div style={{ display: "flex", gap: 20, minWidth: 0 }}>
          <Spec label={t("recipes.card.params")} flex="0 1 auto">
            <span style={specValue} title={params}>{params}</span>
          </Spec>
          <Spec label={t("recipes.card.context")}>
            <span style={specValue}>
              {recipe.context_length > 0 ? formatContext(recipe.context_length) : EMPTY}
            </span>
          </Spec>
          <Spec label={t("recipes.card.minVram")}>
            <span style={specValue}>
              {vram > 0 ? t("recipes.card.vramValue", { gb: vram }) : EMPTY}
            </span>
          </Spec>
          <Spec label={t("recipes.card.quant")} flex="1 1 0%" minWidth={QUANT_MIN_WIDTH}>
            <div style={{ display: "flex", gap: 8, minWidth: 0, overflow: "hidden" }}>
              {chips.shown.map((precision) => (
                <span key={precision} style={quantChip}>
                  {precision}
                </span>
              ))}
              {chips.overflow > 0 && (
                <span style={{ ...quantChip, color: colors.textSecondary }}>
                  +{chips.overflow}
                </span>
              )}
            </div>
          </Spec>
        </div>
        <div style={{ display: "flex", gap: 6, height: 20, alignItems: "center", overflow: "hidden" }}>
          {recipe.tasks.map((task) => (
            <span key={task} style={tagChip}>
              {t(`recipes.task.${task}`, { defaultValue: task })}
            </span>
          ))}
        </div>
      </div>
      <div style={{ height: 1, background: colors.border, flexShrink: 0 }} />
      {incompatible && compat.reason_key && (
        <p style={{ margin: 0, fontSize: font.body, color: colors.textSecondary, ...singleLine }}>
          {t(compat.reason_key, { ...(compat.reason_params ?? {}) })}
        </p>
      )}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: "auto",
        }}
      >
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
            <span style={{ width: 6, height: 6, borderRadius: 999, background: colors.success }} />
            {t("recipes.badge.compatible")}
          </span>
        ) : incompatible ? (
          <span
            title={t("recipes.badge.vramHint")}
            style={{ fontFamily: sans, fontSize: font.caps, fontWeight: 500, color: colors.textSecondary }}
          >
            {t("recipes.badge.incompatible")}
          </span>
        ) : (
          <span />
        )}
        <button onClick={onOpenDetail} style={primaryButton}>
          {t("recipes.card.expand")}
        </button>
      </div>
    </article>
  );
}
