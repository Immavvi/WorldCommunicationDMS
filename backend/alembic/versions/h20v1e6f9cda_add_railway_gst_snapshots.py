"""snapshot the Railway division GSTIN on purchase orders and challans

Revision ID: h20v1e6f9cda
Revises: h20u0d5e8bc9
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20v1e6f9cda"
down_revision = "h20u0d5e8bc9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("supply_challans", sa.Column("customer_gst_snapshot", sa.JSON()))
    op.add_column("purchase_orders", sa.Column("railway_gst_snapshot", sa.JSON()))


def downgrade() -> None:
    op.drop_column("purchase_orders", "railway_gst_snapshot")
    op.drop_column("supply_challans", "customer_gst_snapshot")
