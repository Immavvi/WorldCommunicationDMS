"""remove the asset module

Revision ID: h20o4d9e2b63
Revises: h20n3c8d1a52
Create Date: 2026-12-17
"""

from alembic import op

revision = "h20o4d9e2b63"
down_revision = "h20n3c8d1a52"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Owner decision: Assets are no longer part of WCDMS. The tables were empty when removed.
    op.execute("DELETE FROM numbering_series WHERE document_type = 'ASSET'")
    op.execute("DELETE FROM alert_rules WHERE rule_type IN ('ASSET_EXCEPTION', 'WARRANTY_EXPIRY')")
    op.drop_table("challan_asset_assignments")
    op.drop_table("asset_lifecycle_events")
    op.drop_table("assets")


def downgrade() -> None:
    raise NotImplementedError(
        "The asset module was removed deliberately; restore it from the earlier revision "
        "c13d7a42e890 if it is ever needed again."
    )
