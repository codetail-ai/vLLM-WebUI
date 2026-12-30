import time
import uuid
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db.models import CustomModel, Deployment, Download
from app.models import service as models_service
from app.recipes.models import Recipe, RecipeVariant

CUSTOM_PREFIX = "custom/"
CUSTOM_VARIANT = "default"
REPO_ID_PATTERN = r"^[^/\s]+/[^/\s]+$"

_SOURCE_URLS = {
    "hf": "https://huggingface.co/{repo}",
    "modelscope": "https://www.modelscope.cn/models/{repo}",
}


class CustomModelBody(BaseModel):
    source: Literal["hf", "modelscope", "local"]
    repo_id: str | None = Field(default=None, pattern=REPO_ID_PATTERN)
    revision: str | None = None
    local_path: str | None = None
    name: str | None = None
    context_length: int | None = Field(default=None, ge=1)
    vram_reference_gb: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def _location_matches_source(self) -> "CustomModelBody":
        if self.source == "local":
            if not self.local_path or not Path(self.local_path).is_absolute():
                raise ValueError("local source requires an absolute local_path")
        elif not self.repo_id:
            raise ValueError("hf/modelscope source requires repo_id")
        return self


class CustomModelInUseError(Exception):
    def __init__(self, deployment_ids: list[str]) -> None:
        super().__init__(f"used by deployments: {deployment_ids}")
        self.deployment_ids = deployment_ids


class CustomModelNotFoundError(Exception):
    pass


def is_custom(recipe_id: str) -> bool:
    return recipe_id.startswith(CUSTOM_PREFIX)


def to_recipe(row: CustomModel) -> Recipe:
    location = row.local_path if row.source == "local" else row.repo_id
    template = _SOURCE_URLS.get(row.source)
    return Recipe(
        id=CUSTOM_PREFIX + row.id,
        title=row.name,
        provider="local" if row.source == "local" else location.split("/")[0],
        description="",
        source_url=template.format(repo=row.repo_id) if template else "",
        hf_id=location,
        architecture="",
        parameter_count="",
        active_parameters="",
        context_length=row.context_length or 0,
        min_vllm_version=None,
        tasks=[],
        difficulty="",
        base_args=[],
        base_env={},
        features={},
        variants=[RecipeVariant(
            name=CUSTOM_VARIANT,
            model_id=location,
            precision="auto",
            vram_minimum_gb=row.vram_reference_gb or 0,
            description="",
            extra_args=[],
            min_vllm_version=None,
            extra_env={},
            modelscope_id=row.repo_id if row.source == "modelscope" else None,
        )],
    )


def list_recipes(db: Session) -> list[Recipe]:
    rows = db.scalars(select(CustomModel).order_by(CustomModel.created_at)).all()
    return [to_recipe(r) for r in rows]


def find_recipe(state, recipe_id: str) -> Recipe | None:
    recipe = next((r for r in state.recipe_snapshot.recipes if r.id == recipe_id), None)
    if recipe is not None or not is_custom(recipe_id):
        return recipe
    with state.session_factory() as db:
        row = db.get(CustomModel, recipe_id.removeprefix(CUSTOM_PREFIX))
        return to_recipe(row) if row is not None else None


def _existing_id(db: Session, snapshot_recipes: list[Recipe], body: CustomModelBody) -> str | None:
    if body.source == "local":
        row = db.scalar(select(CustomModel).where(
            CustomModel.source == "local", CustomModel.local_path == body.local_path,
        ))
        return CUSTOM_PREFIX + row.id if row is not None else None
    if body.revision is None:
        repo = body.repo_id.lower()
        for recipe in snapshot_recipes:
            for v in recipe.variants:
                remote = v.modelscope_id if body.source == "modelscope" else v.model_id
                if remote is not None and remote.lower() == repo:
                    return recipe.id
    row = db.scalar(select(CustomModel).where(
        CustomModel.source == body.source,
        CustomModel.repo_id == body.repo_id,
        CustomModel.revision.is_(None) if body.revision is None
        else CustomModel.revision == body.revision,
    ))
    return CUSTOM_PREFIX + row.id if row is not None else None


def create(
    db: Session, settings: Settings, snapshot_recipes: list[Recipe], body: CustomModelBody
) -> tuple[str, bool]:
    body = body.model_copy(update={
        "revision": (body.revision or "").strip() or None,
        "local_path": str(Path(body.local_path)) if body.local_path else None,
    })
    existing = _existing_id(db, snapshot_recipes, body)
    if existing is not None:
        return existing, True
    if body.source == "local":
        check = models_service.check_weights(Path(body.local_path))
        if check.state != "ok":
            raise models_service.LocalPathIntegrityError(check.missing)

    location = body.local_path if body.source == "local" else body.repo_id
    row = CustomModel(
        id=uuid.uuid4().hex[:12],
        name=(body.name or "").strip() or Path(location).name,
        source=body.source,
        repo_id=body.repo_id if body.source != "local" else None,
        revision=body.revision if body.source != "local" else None,
        local_path=body.local_path if body.source == "local" else None,
        context_length=body.context_length,
        vram_reference_gb=body.vram_reference_gb,
        created_at=int(time.time()),
    )
    db.add(row)
    db.flush()
    if body.source == "local":
        models_service.register_local(
            db, settings, to_recipe(row), CUSTOM_VARIANT, body.local_path
        )
    else:
        db.commit()
    return CUSTOM_PREFIX + row.id, False


def remove(db: Session, custom_id: str) -> None:
    row = db.get(CustomModel, custom_id)
    if row is None:
        raise CustomModelNotFoundError(custom_id)
    recipe_id = CUSTOM_PREFIX + custom_id
    in_use = db.scalars(select(Deployment.id).where(Deployment.recipe_id == recipe_id)).all()
    if in_use:
        raise CustomModelInUseError(list(in_use))
    db.execute(delete(Download).where(
        Download.recipe_id == recipe_id, Download.source == "local",
    ))
    db.delete(row)
    db.commit()
