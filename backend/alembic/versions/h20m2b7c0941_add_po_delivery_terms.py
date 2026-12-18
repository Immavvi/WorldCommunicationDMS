"""add purchase order delivery terms

Revision ID: h20m2b7c0941
Revises: h20l1a6b9830
"""

import sqlalchemy as sa

from alembic import op

revision = "h20m2b7c0941"
down_revision = "h20l1a6b9830"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("purchase_orders", sa.Column("delivery_terms", sa.String(200), nullable=True))


def downgrade() -> None:
    op.drop_column("purchase_orders", "delivery_terms")
