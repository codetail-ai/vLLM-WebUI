from typing import Literal

from pydantic import BaseModel, ConfigDict


class RecipeVariant(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    name: str
    model_id: str
    precision: str
    vram_minimum_gb: float
    description: str
    extra_args: list[str]
    min_vllm_version: str | None
    extra_env: dict[str, str]
    modelscope_id: str | None
    thinking_default: bool | None = None


class RecipeFeature(BaseModel):
    description: str
    args: list[str]


class Recipe(BaseModel):
    id: str
    title: str
    provider: str
    description: str
    source_url: str
    hf_id: str
    architecture: str
    parameter_count: str
    active_parameters: str
    context_length: int
    min_vllm_version: str | None
    tasks: list[str]
    difficulty: str
    base_args: list[str]
    base_env: dict[str, str]
    features: dict[str, RecipeFeature]
    variants: list[RecipeVariant]
    released_at: str | None = None


class SnapshotSource(BaseModel):
    repo: str
    commit: str
    synced_at: str


class RecipeSnapshot(BaseModel):
    schema_version: Literal[2]
    source: SnapshotSource
    recipes: list[Recipe]
