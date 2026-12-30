from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'd5a8e3f1c7b2'
down_revision: str | Sequence[str] | None = 'b7d3f1a8c2e5'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("downloads") as batch_op:
        batch_op.add_column(sa.Column("revision", sa.String(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("downloads") as batch_op:
        batch_op.drop_column("revision")
