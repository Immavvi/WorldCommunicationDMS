"""Soft delete for purchase orders

Revision ID: h35c0d4a7e326
Revises: h34b9c3f6e215
"""

import sqlalchemy as sa

from alembic import op

revision = "h35c0d4a7e326"
down_revision = "h34b9c3f6e215"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("purchase_orders", sa.Column("deleted_at", sa.DateTime(timezone=True)))
    op.add_column("purchase_orders", sa.Column("deleted_by_user_id", sa.Uuid()))
    op.add_column("purchase_orders", sa.Column("delete_reason", sa.String(500)))
    op.create_foreign_key(
        "fk_purchase_orders_deleted_by_user_id",
        "purchase_orders",
        "users",
        ["deleted_by_user_id"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_purchase_orders_deleted_by_user_id", "purchase_orders", type_="foreignkey"
    )
    op.drop_column("purchase_orders", "delete_reason")
    op.drop_column("purchase_orders", "deleted_by_user_id")
    op.drop_column("purchase_orders", "deleted_at")
