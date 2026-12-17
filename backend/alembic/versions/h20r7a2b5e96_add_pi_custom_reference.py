"""add proforma invoice custom reference

Revision ID: h20r7a2b5e96
Revises: h20q6f1a4d85
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20r7a2b5e96"
down_revision = "h20q6f1a4d85"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("proforma_invoices", sa.Column("custom_reference", sa.String(255)))


def downgrade() -> None:
    op.drop_column("proforma_invoices", "custom_reference")
