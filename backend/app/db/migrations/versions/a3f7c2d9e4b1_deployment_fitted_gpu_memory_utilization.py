from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'a3f7c2d9e4b1'
down_revision: str | Sequence[str] | None = 'd5a8e3f1c7b2'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.add_column(sa.Column("fitted_gpu_memory_utilization", sa.Float(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.drop_column("fitted_gpu_memory_utilization")
