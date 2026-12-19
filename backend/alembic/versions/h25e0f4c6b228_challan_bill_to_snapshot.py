"""challan bill-to snapshot (division Sr.DSTE)

Revision ID: h25e0f4c6b228
Revises: h24d9e3b5a117
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h25e0f4c6b228"
down_revision = "h24d9e3b5a117"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("supply_challans", sa.Column("bill_to_snapshot", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("supply_challans", "bill_to_snapshot")
