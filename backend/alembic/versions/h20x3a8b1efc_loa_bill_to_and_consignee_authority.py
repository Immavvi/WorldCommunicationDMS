"""LOA bill-to authority (Sr.DSTE) and consignee

Revision ID: h20x3a8b1efc
Revises: h20w2f7a0deb
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20x3a8b1efc"
down_revision = "h20w2f7a0deb"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("loas", sa.Column("bill_to_authority_id", sa.Uuid()))
    op.add_column("loas", sa.Column("consignee_authority_id", sa.Uuid()))
    op.create_foreign_key(
        "fk_loas_bill_to_authority", "loas", "railway_authorities", ["bill_to_authority_id"], ["id"]
    )
    op.create_foreign_key(
        "fk_loas_consignee_authority",
        "loas",
        "railway_authorities",
        ["consignee_authority_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_loas_consignee_authority", "loas", type_="foreignkey")
    op.drop_constraint("fk_loas_bill_to_authority", "loas", type_="foreignkey")
    op.drop_column("loas", "consignee_authority_id")
    op.drop_column("loas", "bill_to_authority_id")
