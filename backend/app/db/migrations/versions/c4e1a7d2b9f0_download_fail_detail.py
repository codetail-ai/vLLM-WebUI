from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'c4e1a7d2b9f0'
down_revision: str | Sequence[str] | None = '9893ff63d61b'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("downloads") as batch_op:
        batch_op.add_column(sa.Column("fail_detail", sa.String(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("downloads") as batch_op:
        batch_op.drop_column("fail_detail")
