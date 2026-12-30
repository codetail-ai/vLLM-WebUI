import type { CSSProperties } from "react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useRecipesList } from "../../core/hooks/useRecipesList";
import {
  filtersFromParams,
  filtersToParams,
  type RecipeFilters,
  type RecipeView,
} from "../../core/lib/filter";
import { Button } from "../components/Button";
import { ErrorAlert } from "../components/ErrorAlert";
import { AppShell } from "../components/Sidebar";
import { FilterBar } from "../components/recipes/FilterBar";
import { GpuChip } from "../components/recipes/GpuChip";
import { NoGpuGuide } from "../components/recipes/NoGpuGuide";
import { Pagination } from "../components/recipes/Pagination";
import { RecipeCard } from "../components/recipes/RecipeCard";
import { RecipeDetailModal } from "../components/recipes/RecipeDetailModal";
import { GRID_GAP, MIN_COLUMN_WIDTH, useGridPageSize } from "../components/recipes/useGridPageSize";
import { colors, font, radius, sans } from "../theme";

const mutedText: CSSProperties = { fontFamily: sans, fontSize: font.body, color: colors.textSecondary };

const tabStyle = (active: boolean): CSSProperties => ({
  padding: "7px 14px",
  background: active ? colors.card : "transparent",
  border: "none",
  borderRadius: radius.btn,
  boxShadow: active ? "0 1px 2px rgba(0, 0, 0, 0.05)" : "none",
  color: active ? colors.textPrimary : colors.textSecondary,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: active ? 600 : 500,
  cursor: "pointer",
});

export default function RecipesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const pageSize = useGridPageSize(gridEl);
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const setFilters = useCallback(
    (next: RecipeFilters) => setParams(filtersToParams(next), { replace: true }),
    [setParams],
  );
  const {
    visible, pageItems, families, taskCounts, viewTotal, hasActiveFilters, page, pageCount,
    rangeFrom, rangeTo, isPending, isError, isSuccess, hardware, detailRecipe, actions,
  } = useRecipesList(pageSize, filters, setFilters);
  const switchView = (view: RecipeView) => {
    if (view !== filters.view) actions.setFilters({ ...filters, view, family: "", task: "" });
  };
  const goRegister = () => navigate("/recipes/register");

  return (
    <AppShell>
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
            {t("recipes.title")}
          </h1>
          <span style={{ fontSize: font.caps, color: colors.textSecondary }}>{t("recipes.subtitle")}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div
            role="tablist"
            style={{ display: "flex", gap: 2, padding: 3, background: colors.bgSidebar, borderRadius: radius.sm }}
          >
            {(["recipes", "custom"] as const).map((view) => (
              <button
                key={view}
                role="tab"
                aria-selected={filters.view === view}
                onClick={() => switchView(view)}
                style={tabStyle(filters.view === view)}
              >
                {t(`recipes.tabs.${view}`)}
              </button>
            ))}
          </div>
          <Button variant="ghost" onClick={goRegister}>
            {t("recipes.registerButton")}
          </Button>
          {hardware?.status === "ok" && <GpuChip info={hardware} />}
        </div>
      </header>
      <main
        style={{
          padding: "24px 32px 32px",
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        {hardware?.status === "no_gpu" && (
          <NoGpuGuide errorKey={hardware.error_key} />
        )}
        {isSuccess && (
          <FilterBar
            filters={filters}
            onChange={actions.setFilters}
            families={families}
            taskCounts={taskCounts}
            compatToggleDisabled={hardware?.status !== "ok"}
            from={rangeFrom}
            to={rangeTo}
            total={visible.length}
          />
        )}
        {isPending && <p style={mutedText}>{t("recipes.loading")}</p>}
        {isError && (
          <ErrorAlert message={t("recipes.error")} onRetry={actions.retryLoad} />
        )}
        {isSuccess && visible.length === 0 && (
          viewTotal === 0 && filters.view === "custom" ? (
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <p style={{ ...mutedText, margin: 0 }}>{t("recipes.customEmpty")}</p>
              <Button variant="primary" onClick={goRegister}>
                {t("recipes.registerButton")}
              </Button>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <p style={{ ...mutedText, margin: 0 }}>{t("recipes.empty")}</p>
              {hasActiveFilters && (
                <Button variant="ghost" onClick={actions.clearFilters}>
                  {t("recipes.clearFilters")}
                </Button>
              )}
            </div>
          )
        )}
        {isSuccess && visible.length > 0 && (
          <>
            <div
              ref={setGridEl}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(auto-fill, minmax(${MIN_COLUMN_WIDTH}px, 1fr))`,
                gap: GRID_GAP,
              }}
            >
              {pageItems.map((recipe) => (
                <RecipeCard
                  key={recipe.id}
                  recipe={recipe}
                  onOpenDetail={() => actions.openDetail(recipe.id)}
                />
              ))}
            </div>
            {pageCount > 1 && (
              <Pagination
                page={page}
                pageCount={pageCount}
                perPage={pageSize}
                onChange={actions.setPage}
              />
            )}
          </>
        )}
      </main>
      <RecipeDetailModal
        recipe={detailRecipe}
        hardwareOk={hardware?.status === "ok"}
        onClose={actions.closeDetail}
      />
    </AppShell>
  );
}
