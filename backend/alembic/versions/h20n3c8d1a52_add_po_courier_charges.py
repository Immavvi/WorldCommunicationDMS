"""add purchase order courier charges

Revision ID: h20n3c8d1a52
Revises: h20m2b7c0941
"""

import sqlalchemy as sa

from alembic import op

revision = "h20n3c8d1a52"
down_revision = "h20m2b7c0941"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "purchase_orders",
        sa.Column("courier_charges", sa.Numeric(18, 2), nullable=False, server_default="0"),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("courier_gst_percent", sa.Numeric(7, 4), nullable=False, server_default="18"),
    )


def downgrade() -> None:
    op.drop_column("purchase_orders", "courier_gst_percent")
    op.drop_column("purchase_orders", "courier_charges")
