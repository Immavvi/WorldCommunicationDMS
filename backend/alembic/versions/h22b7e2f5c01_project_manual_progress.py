"""rough internal progress percentages on projects

Revision ID: h22b7e2f5c01
Revises: h21a6d1e4fbc
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h22b7e2f5c01"
down_revision = "h21a6d1e4fbc"
branch_labels = None
depends_on = None

COLUMNS = ("procurement", "received", "dispatch", "billing")


def upgrade() -> None:
    for name in COLUMNS:
        op.add_column("projects", sa.Column(f"manual_{name}_percent", sa.SmallInteger()))
        op.create_check_constraint(
            f"ck_projects_manual_{name}_percent",
            "projects",
            f"manual_{name}_percent IS NULL OR manual_{name}_percent BETWEEN 0 AND 100",
        )


def downgrade() -> None:
    for name in COLUMNS:
        op.drop_constraint(f"ck_projects_manual_{name}_percent", "projects", type_="check")
        op.drop_column("projects", f"manual_{name}_percent")
