from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'e5b8f3c1a2d7'
down_revision: str | Sequence[str] | None = 'c4e7a2d91f30'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.add_column(sa.Column("last_good_overrides", sa.String(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.drop_column("last_good_overrides")
