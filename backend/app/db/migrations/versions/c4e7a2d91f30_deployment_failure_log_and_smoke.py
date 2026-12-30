from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'c4e7a2d91f30'
down_revision: str | Sequence[str] | None = 'c4e1a7d2b9f0'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.add_column(sa.Column("failure_log", sa.String(), nullable=True))
        batch_op.add_column(sa.Column("failed_at", sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column("smoke_result", sa.String(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.drop_column("smoke_result")
        batch_op.drop_column("failed_at")
        batch_op.drop_column("failure_log")
