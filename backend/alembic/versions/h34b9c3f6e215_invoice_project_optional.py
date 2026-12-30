"""A general-customer tax invoice is not raised against a project

Revision ID: h34b9c3f6e215
Revises: h33a8b2e5d104
"""

import sqlalchemy as sa
from alembic import op

revision = "h34b9c3f6e215"
down_revision = "h33a8b2e5d104"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("tax_invoices", "project_id", existing_type=sa.Uuid(), nullable=True)


def downgrade() -> None:
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM tax_invoices WHERE project_id IS NULL) THEN "
        "RAISE EXCEPTION 'Invoices without a project exist; cannot make project_id required.'; "
        "END IF; END $$"
    )
    op.alter_column("tax_invoices", "project_id", existing_type=sa.Uuid(), nullable=False)
