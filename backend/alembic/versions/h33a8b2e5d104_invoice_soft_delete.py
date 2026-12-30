"""Soft delete for cancelled tax invoices

Revision ID: h33a8b2e5d104
Revises: h32f7a1d4c993
"""

import sqlalchemy as sa
from alembic import op

revision = "h33a8b2e5d104"
down_revision = "h32f7a1d4c993"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tax_invoices", sa.Column("deleted_at", sa.DateTime(timezone=True)))
    op.add_column("tax_invoices", sa.Column("deleted_by_user_id", sa.Uuid()))
    op.add_column("tax_invoices", sa.Column("delete_reason", sa.String(500)))
    op.create_foreign_key(
        "fk_tax_invoices_deleted_by_user_id", "tax_invoices", "users", ["deleted_by_user_id"], ["id"]
    )


def downgrade() -> None:
    op.drop_constraint("fk_tax_invoices_deleted_by_user_id", "tax_invoices", type_="foreignkey")
    op.drop_column("tax_invoices", "delete_reason")
    op.drop_column("tax_invoices", "deleted_by_user_id")
    op.drop_column("tax_invoices", "deleted_at")
