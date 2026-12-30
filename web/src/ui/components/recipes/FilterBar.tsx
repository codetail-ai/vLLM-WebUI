import { MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { colors, font, radius, sans } from "../../theme";
import type { RecipeFilters } from "../../../core/lib/filter";
import { VRAM_OPTIONS } from "../../../core/lib/filter";

const selectStyle: CSSProperties = {
  boxSizing: "border-box",
  padding: "9px 12px",
  background: colors.bgSidebar,
  color: colors.textSecondary,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  fontFamily: sans,
  fontSize: font.body,
  cursor: "pointer",
};

export function FilterBar({
  filters,
  onChange,
  families,
  taskCounts,
  compatToggleDisabled,
  from,
  to,
  total,
}: {
  filters: RecipeFilters;
  onChange: (next: RecipeFilters) => void;
  families: string[];
  taskCounts: Record<string, number>;
  compatToggleDisabled: boolean;
  from: number;
  to: number;
  total: number;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(filters.search);
  const composing = useRef(false);
  const inFlight = useRef([filters.search]);

  useEffect(() => {
    const echo = inFlight.current.indexOf(filters.search);
    if (echo === -1) {
      inFlight.current = [filters.search];
      setText(filters.search);
    } else {
      inFlight.current = inFlight.current.slice(echo);
    }
  }, [filters.search]);

  const change = (patch: Partial<RecipeFilters>) => onChange({ ...filters, search: text, ...patch });
  const pushSearch = (search: string) => {
    if (composing.current || search === inFlight.current.at(-1)) return;
    inFlight.current.push(search);
    change({ search });
  };

  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            width: 280,
            boxSizing: "border-box",
            padding: "9px 12px",
            background: colors.bgSidebar,
            border: `1px solid ${colors.border}`,
            borderRadius: radius.btn,
          }}
        >
          <MagnifyingGlass size={15} color={colors.textSecondary} />
          <input
            type="search"
            placeholder={t("recipes.searchPlaceholder")}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              pushSearch(e.target.value);
            }}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(e) => {
              composing.current = false;
              pushSearch(e.currentTarget.value);
            }}
            onBlur={() => {
              inFlight.current = inFlight.current.slice(-1);
            }}
            style={{
              flex: 1,
              minWidth: 0,
              background: "transparent",
              border: "none",
              outline: "none",
              fontFamily: sans,
              fontSize: font.body,
              color: colors.textPrimary,
            }}
          />
        </div>
        <select
          aria-label={t("recipes.familyAll")}
          value={filters.family}
          onChange={(e) => change({ family: e.target.value })}
          style={selectStyle}
        >
          <option value="">{t("recipes.familyAll")}</option>
          {families.map((family) => (
            <option key={family} value={family}>
              {family}
            </option>
          ))}
        </select>
        <select
          aria-label={t("recipes.vramAll")}
          value={filters.maxVram ?? ""}
          onChange={(e) =>
            change({ maxVram: e.target.value === "" ? null : Number(e.target.value) })
          }
          style={selectStyle}
        >
          <option value="">{t("recipes.vramAll")}</option>
          {VRAM_OPTIONS.map((gb) => (
            <option key={gb} value={gb}>
              {t("recipes.vramOption", { gb })}
            </option>
          ))}
        </select>
        <select
          aria-label={t("recipes.taskAll")}
          value={filters.task}
          onChange={(e) => change({ task: e.target.value })}
          style={selectStyle}
        >
          <option value="">{t("recipes.taskAll")}</option>
          {Object.entries(taskCounts).map(([task, count]) => (
            <option key={task} value={task}>
              {t("recipes.taskOption", { task: t(`recipes.task.${task}`, { defaultValue: task }), count })}
            </option>
          ))}
        </select>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontFamily: sans,
            fontSize: font.body,
            color: compatToggleDisabled ? colors.textSoft : colors.textSecondary,
          }}
        >
          <input
            type="checkbox"
            checked={filters.onlyCompatible}
            disabled={compatToggleDisabled}
            onChange={(e) => change({ onlyCompatible: e.target.checked })}
            style={{ accentColor: colors.accent }}
          />
          {t("recipes.onlyCompatible")}
        </label>
      </div>
      <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary }}>
        {t("recipes.shownCount", { from, to, total })}
      </span>
    </div>
  );
}
