"""Variation lines may carry unit text only

Revision ID: h20z5c0d3eab
Revises: h20y4b9c2fda
Create Date: 2026-12-19
"""

import sqlalchemy as sa

from alembic import op

revision = "h20z5c0d3eab"
down_revision = "h20y4b9c2fda"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("loa_variation_lines", sa.Column("unit_text", sa.String(100), nullable=True))
    op.alter_column("loa_variation_lines", "unit_id", existing_type=sa.Uuid(), nullable=True)


def downgrade() -> None:
    op.alter_column("loa_variation_lines", "unit_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_column("loa_variation_lines", "unit_text")
