from collections.abc import Sequence

from alembic import op

revision: str = '9893ff63d61b'
down_revision: str | Sequence[str] | None = '2aafc7bfb225'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DOWNLOAD_STATUSES = (
    "pending", "downloading", "awaiting_token", "completed", "failed", "canceled",
)
_DEPLOYMENT_STATUSES = (
    "pending", "pulling_image", "starting_container", "checking_health",
    "running", "stopping", "stopped", "failed",
)


def _in_clause(values: Sequence[str]) -> str:
    return "status IN ({})".format(", ".join(f"'{value}'" for value in values))


def upgrade() -> None:
    with op.batch_alter_table("downloads") as batch_op:
        batch_op.create_check_constraint("ck_downloads_status", _in_clause(_DOWNLOAD_STATUSES))
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.create_check_constraint("ck_deployments_status", _in_clause(_DEPLOYMENT_STATUSES))


def downgrade() -> None:
    with op.batch_alter_table("deployments") as batch_op:
        batch_op.drop_constraint("ck_deployments_status", type_="check")
    with op.batch_alter_table("downloads") as batch_op:
        batch_op.drop_constraint("ck_downloads_status", type_="check")
