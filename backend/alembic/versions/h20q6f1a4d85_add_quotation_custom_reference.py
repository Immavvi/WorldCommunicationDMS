"""add quotation custom reference

Revision ID: h20q6f1a4d85
Revises: h20p5e0f3c74
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20q6f1a4d85"
down_revision = "h20p5e0f3c74"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("quotations", sa.Column("custom_reference", sa.String(255)))


def downgrade() -> None:
    op.drop_column("quotations", "custom_reference")
