"""challan line link to the catalogue model it was supplied under

Revision ID: h27a2b6e8d44a
Revises: h26f1a5d7c339
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h27a2b6e8d44a"
down_revision = "h26f1a5d7c339"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("supply_challan_lines", sa.Column("product_model_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_challan_lines_product_model",
        "supply_challan_lines",
        "product_models",
        ["product_model_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint("fk_challan_lines_product_model", "supply_challan_lines", type_="foreignkey")
    op.drop_column("supply_challan_lines", "product_model_id")
