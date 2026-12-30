import { useQuery } from "@tanstack/react-query";
import { fetchRecipe, type RecipeDetail, type RecipeVariant } from "../api/recipes";

export interface RecipeDetailVariant extends RecipeVariant {
  fits: boolean | undefined;
}

export interface RecipeDetailState {
  isPending: boolean;
  isError: boolean;
  detail: RecipeDetail | null;
  variants: RecipeDetailVariant[];
}

export function useRecipeDetail(recipeId: string): RecipeDetailState {
  const { data, isPending, isLoadingError } = useQuery({
    queryKey: ["recipe", recipeId],
    queryFn: () => fetchRecipe(recipeId),
  });

  const fitsByName = new Map(data?.compatibility.variants.map((v) => [v.name, v.fits]) ?? []);

  return {
    isPending,
    isError: isLoadingError,
    detail: data ?? null,
    variants: data?.variants.map((v) => ({ ...v, fits: fitsByName.get(v.name) })) ?? [],
  };
}
