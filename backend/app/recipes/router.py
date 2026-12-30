from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import i18n_keys
from app.config import Settings, get_settings
from app.db.session import get_db
from app.hardware.service import detect_hardware
from app.models import service as models_service
from app.recipes import custom
from app.recipes.compatibility import Compatibility, evaluate
from app.recipes.models import Recipe, SnapshotSource

router = APIRouter()


class VariantSummary(BaseModel):
    name: str
    model_id: str
    precision: str
    vram_minimum_gb: float
    modelscope_id: str | None


class RecipeListItem(BaseModel):
    id: str
    title: str
    hf_id: str
    provider: str
    description: str
    parameter_count: str
    active_parameters: str
    architecture: str
    context_length: int
    min_vllm_version: str | None
    tasks: list[str]
    source_url: str
    released_at: str | None
    custom: bool
    variants: list[VariantSummary]
    compatibility: Compatibility


class RecipeListResponse(BaseModel):
    source: SnapshotSource
    recipes: list[RecipeListItem]


class RecipeDetailResponse(Recipe):
    custom: bool
    compatibility: Compatibility


def _list_item(recipe: Recipe, compatibility: Compatibility) -> RecipeListItem:
    return RecipeListItem(
        id=recipe.id,
        title=recipe.title,
        hf_id=recipe.hf_id,
        provider=recipe.provider,
        description=recipe.description,
        parameter_count=recipe.parameter_count,
        active_parameters=recipe.active_parameters,
        architecture=recipe.architecture,
        context_length=recipe.context_length,
        min_vllm_version=recipe.min_vllm_version,
        tasks=recipe.tasks,
        source_url=recipe.source_url,
        released_at=recipe.released_at,
        custom=custom.is_custom(recipe.id),
        variants=[
            VariantSummary(
                name=v.name, model_id=v.model_id, precision=v.precision,
                vram_minimum_gb=v.vram_minimum_gb, modelscope_id=v.modelscope_id,
            )
            for v in recipe.variants
        ],
        compatibility=compatibility,
    )


@router.get("/api/recipes")
def list_recipes(request: Request, db: Session = Depends(get_db)) -> RecipeListResponse:
    snapshot = request.app.state.recipe_snapshot
    hw = detect_hardware(get_settings())
    recipes = [*snapshot.recipes, *custom.list_recipes(db)]
    return RecipeListResponse(
        source=snapshot.source,
        recipes=[_list_item(r, evaluate(r, hw)) for r in recipes],
    )


class CustomCreated(BaseModel):
    id: str
    duplicate: bool


@router.post("/api/recipes/custom", status_code=201)
def create_custom(
    body: custom.CustomModelBody,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> CustomCreated:
    try:
        recipe_id, duplicate = custom.create(
            db, settings, request.app.state.recipe_snapshot.recipes, body
        )
    except models_service.LocalPathIntegrityError as exc:
        raise HTTPException(status_code=400, detail=i18n_keys.MODELS_LOCAL_MISSING_FILES) from exc
    if duplicate:
        response.status_code = 200
    return CustomCreated(id=recipe_id, duplicate=duplicate)


class CheckWeightsBody(BaseModel):
    path: str


@router.post("/api/recipes/custom/check-weights")
def check_weights(body: CheckWeightsBody) -> models_service.WeightCheck:
    return models_service.check_weights(Path(body.path))


@router.delete("/api/recipes/custom/{custom_id}", status_code=204)
def delete_custom(custom_id: str, db: Session = Depends(get_db)) -> None:
    try:
        custom.remove(db, custom_id)
    except custom.CustomModelNotFoundError as exc:
        raise HTTPException(status_code=404, detail=i18n_keys.RECIPES_NOT_FOUND) from exc
    except custom.CustomModelInUseError as exc:
        raise HTTPException(status_code=409, detail=i18n_keys.RECIPES_CUSTOM_IN_USE) from exc


@router.get("/api/recipes/{recipe_id:path}")
def get_recipe(recipe_id: str, request: Request) -> RecipeDetailResponse:
    recipe = custom.find_recipe(request.app.state, recipe_id)
    if recipe is None:
        raise HTTPException(status_code=404, detail=i18n_keys.RECIPES_NOT_FOUND)
    hw = detect_hardware(get_settings())
    return RecipeDetailResponse(
        **recipe.model_dump(), custom=custom.is_custom(recipe.id),
        compatibility=evaluate(recipe, hw),
    )
