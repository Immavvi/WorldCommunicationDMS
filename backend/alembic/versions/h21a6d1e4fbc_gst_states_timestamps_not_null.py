"""gst_states timestamps are required, as the model declares

Revision ID: h21a6d1e4fbc
Revises: h20z5c0d3eab
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h21a6d1e4fbc"
down_revision = "h20z5c0d3eab"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for column in ("created_at", "updated_at"):
        op.execute(f"UPDATE gst_states SET {column} = now() WHERE {column} IS NULL")
        op.alter_column(
            "gst_states", column, existing_type=sa.DateTime(timezone=True), nullable=False
        )


def downgrade() -> None:
    for column in ("created_at", "updated_at"):
        op.alter_column(
            "gst_states", column, existing_type=sa.DateTime(timezone=True), nullable=True
        )
