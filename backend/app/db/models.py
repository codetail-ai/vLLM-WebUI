from collections.abc import Iterable

from sqlalchemy import CheckConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.benchmarks.statuses import BenchmarkStatus
from app.db.base import Base
from app.deployments.statuses import PERSISTED_DEPLOYMENT_STATUSES
from app.models.statuses import DownloadStatus


def _status_check(table: str, values: Iterable[str]) -> CheckConstraint:
    listed = ", ".join(f"'{value}'" for value in values)
    return CheckConstraint(f"status IN ({listed})", name=f"ck_{table}_status")


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[str]


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    token_hash: Mapped[str] = mapped_column(primary_key=True)
    expires_at: Mapped[int]


class Download(Base):
    __tablename__ = "downloads"
    __table_args__ = (_status_check("downloads", DownloadStatus),)

    id: Mapped[str] = mapped_column(primary_key=True)
    recipe_id: Mapped[str]
    variant_name: Mapped[str]
    source: Mapped[str]
    repo_id: Mapped[str]
    dest_path: Mapped[str]
    status: Mapped[str]
    fail_reason: Mapped[str | None]
    fail_detail: Mapped[str | None] = mapped_column(default=None)
    retry_count: Mapped[int] = mapped_column(default=0)
    bytes_done: Mapped[int] = mapped_column(default=0)
    bytes_total: Mapped[int] = mapped_column(default=0)
    hf_token_encrypted: Mapped[str | None]
    revision: Mapped[str | None] = mapped_column(default=None)
    created_at: Mapped[int]
    updated_at: Mapped[int]


class Deployment(Base):
    __tablename__ = "deployments"
    __table_args__ = (_status_check("deployments", PERSISTED_DEPLOYMENT_STATUSES),)

    id: Mapped[str] = mapped_column(primary_key=True)
    recipe_id: Mapped[str]
    variant_name: Mapped[str]
    model_path: Mapped[str]
    port: Mapped[int]
    served_model_name: Mapped[str]
    engine_overrides: Mapped[str | None]
    gpu_indices: Mapped[str]
    api_key_encrypted: Mapped[str]
    container_id: Mapped[str | None]
    container_name: Mapped[str | None]
    image_tag: Mapped[str]
    status: Mapped[str]
    error_key: Mapped[str | None]
    error_params: Mapped[str | None]
    failure_log: Mapped[str | None]
    failed_at: Mapped[int | None]
    smoke_result: Mapped[str | None]
    last_good_overrides: Mapped[str | None] = mapped_column(default=None)
    fitted_gpu_memory_utilization: Mapped[float | None] = mapped_column(default=None)
    started_at: Mapped[int | None]
    created_at: Mapped[int]
    updated_at: Mapped[int]


class CustomModel(Base):
    __tablename__ = "custom_models"

    id: Mapped[str] = mapped_column(primary_key=True)
    name: Mapped[str]
    source: Mapped[str]
    repo_id: Mapped[str | None]
    revision: Mapped[str | None]
    local_path: Mapped[str | None]
    context_length: Mapped[int | None]
    vram_reference_gb: Mapped[float | None]
    created_at: Mapped[int]


class BenchmarkRun(Base):
    __tablename__ = "benchmark_runs"
    __table_args__ = (_status_check("benchmark_runs", BenchmarkStatus),)

    id: Mapped[str] = mapped_column(primary_key=True)
    deployment_id: Mapped[str]
    scenario: Mapped[str]
    prompt_tokens: Mapped[int]
    output_tokens: Mapped[int]
    concurrency_levels: Mapped[str]
    seconds_per_level: Mapped[int]
    status: Mapped[str]
    abort_reason: Mapped[str | None]
    abort_detail: Mapped[str | None]
    environment: Mapped[str]
    created_at: Mapped[int]
    finished_at: Mapped[int | None]


class BenchmarkCell(Base):
    __tablename__ = "benchmark_cells"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(index=True)
    concurrency: Mapped[int]
    prompt_tokens: Mapped[int]
    output_tokens: Mapped[int]
    completed: Mapped[int]
    errored: Mapped[int]
    error_rate: Mapped[float]
    ttft_p50_ms: Mapped[float | None]
    ttft_p95_ms: Mapped[float | None]
    ttft_p99_ms: Mapped[float | None]
    itl_p50_ms: Mapped[float | None]
    itl_p95_ms: Mapped[float | None]
    itl_p99_ms: Mapped[float | None]
    latency_p50_ms: Mapped[float | None]
    latency_p95_ms: Mapped[float | None]
    latency_p99_ms: Mapped[float | None]
    output_tps: Mapped[float]
    rps: Mapped[float]
