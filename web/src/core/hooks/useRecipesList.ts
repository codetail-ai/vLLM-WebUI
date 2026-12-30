import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchHardware, hardwareQueryKey, type HardwareInfo } from "../api/hardware";
import { fetchRecipes, type RecipeListItem } from "../api/recipes";
import {
  defaultFilters,
  familiesOf,
  filterRecipes,
  hasActiveFilters,
  inView,
  sortRecipes,
  taskCountsOf,
  type RecipeFilters,
} from "../lib/filter";

export interface RecipesListState {
  visible: RecipeListItem[];
  pageItems: RecipeListItem[];
  families: string[];
  taskCounts: Record<string, number>;
  viewTotal: number;
  hasActiveFilters: boolean;
  filters: RecipeFilters;
  page: number;
  pageCount: number;
  rangeFrom: number;
  rangeTo: number;
  isPending: boolean;
  isError: boolean;
  isSuccess: boolean;
  hardware: HardwareInfo | null;
  detailRecipe: RecipeListItem | null;
  actions: {
    setFilters: (next: RecipeFilters) => void;
    clearFilters: () => void;
    setPage: (page: number) => void;
    openDetail: (recipeId: string) => void;
    closeDetail: () => void;
    retryLoad: () => void;
  };
}

export function useRecipesList(
  pageSize: number,
  filters: RecipeFilters,
  onFiltersChange: (next: RecipeFilters) => void,
): RecipesListState {
  const recipesQuery = useQuery({ queryKey: ["recipes"], queryFn: fetchRecipes });
  const hardwareQuery = useQuery({ queryKey: hardwareQueryKey, queryFn: fetchHardware });
  const [page, setPageState] = useState(1);
  const [detailRecipeId, setDetailRecipeId] = useState<string | null>(null);

  const recipes = useMemo(() => recipesQuery.data?.recipes ?? [], [recipesQuery.data]);
  const scoped = useMemo(() => inView(recipes, filters.view), [recipes, filters.view]);
  const visible = useMemo(() => sortRecipes(filterRecipes(recipes, filters)), [recipes, filters]);
  const families = useMemo(() => familiesOf(scoped), [scoped]);
  const taskCounts = useMemo(() => taskCountsOf(scoped), [scoped]);

  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * pageSize;
  const pageItems = visible.slice(start, start + pageSize);

  const setFilters = useCallback(
    (next: RecipeFilters) => {
      onFiltersChange(next);
      setPageState(1);
    },
    [onFiltersChange],
  );
  const { view } = filters;
  const clearFilters = useCallback(
    () => setFilters({ ...defaultFilters, view }),
    [setFilters, view],
  );
  const setPage = useCallback((next: number) => setPageState(next), []);
  const openDetail = useCallback((recipeId: string) => setDetailRecipeId(recipeId), []);
  const closeDetail = useCallback(() => setDetailRecipeId(null), []);

  const { refetch } = recipesQuery;
  const retryLoad = useCallback(() => {
    void refetch();
  }, [refetch]);

  const actions = useMemo(
    () => ({ setFilters, clearFilters, setPage, openDetail, closeDetail, retryLoad }),
    [setFilters, clearFilters, setPage, openDetail, closeDetail, retryLoad],
  );

  return {
    visible,
    pageItems,
    families,
    taskCounts,
    viewTotal: scoped.length,
    hasActiveFilters: hasActiveFilters(filters),
    filters,
    page: currentPage,
    pageCount,
    rangeFrom: visible.length === 0 ? 0 : start + 1,
    rangeTo: start + pageItems.length,
    isPending: recipesQuery.isPending,
    isError: recipesQuery.isLoadingError,
    isSuccess: recipesQuery.data !== undefined,
    hardware: hardwareQuery.data ?? null,
    detailRecipe: visible.find((r) => r.id === detailRecipeId) ?? null,
    actions,
  };
}
