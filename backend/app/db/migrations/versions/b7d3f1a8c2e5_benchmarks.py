from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'b7d3f1a8c2e5'
down_revision: str | Sequence[str] | None = 'e5b8c3f1a7d2'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_STATUSES = ("queued", "running", "completed", "failed", "canceled")


def upgrade() -> None:
    op.create_table(
        "benchmark_runs",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("deployment_id", sa.String(), nullable=False),
        sa.Column("scenario", sa.String(), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("concurrency_levels", sa.String(), nullable=False),
        sa.Column("seconds_per_level", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("abort_reason", sa.String(), nullable=True),
        sa.Column("abort_detail", sa.String(), nullable=True),
        sa.Column("environment", sa.String(), nullable=False),
        sa.Column("created_at", sa.Integer(), nullable=False),
        sa.Column("finished_at", sa.Integer(), nullable=True),
        sa.CheckConstraint(
            "status IN ({})".format(", ".join(f"'{s}'" for s in _STATUSES)),
            name="ck_benchmark_runs_status",
        ),
    )
    op.create_table(
        "benchmark_cells",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", sa.String(), nullable=False),
        sa.Column("concurrency", sa.Integer(), nullable=False),
        sa.Column("prompt_tokens", sa.Integer(), nullable=False),
        sa.Column("output_tokens", sa.Integer(), nullable=False),
        sa.Column("completed", sa.Integer(), nullable=False),
        sa.Column("errored", sa.Integer(), nullable=False),
        sa.Column("error_rate", sa.Float(), nullable=False),
        *[
            sa.Column(f"{metric}_{p}_ms", sa.Float(), nullable=True)
            for metric in ("ttft", "itl", "latency")
            for p in ("p50", "p95", "p99")
        ],
        sa.Column("output_tps", sa.Float(), nullable=False),
        sa.Column("rps", sa.Float(), nullable=False),
    )
    op.create_index("ix_benchmark_cells_run_id", "benchmark_cells", ["run_id"])


def downgrade() -> None:
    op.drop_index("ix_benchmark_cells_run_id", table_name="benchmark_cells")
    op.drop_table("benchmark_cells")
    op.drop_table("benchmark_runs")
