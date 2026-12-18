"""LOA agreement number; Railway invoice lines not tied to a PI line

Revision ID: h20w2f7a0deb
Revises: h20v1e6f9cda
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20w2f7a0deb"
down_revision = "h20v1e6f9cda"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("loas", sa.Column("agreement_number", sa.String(100)))
    op.add_column("tax_invoices", sa.Column("agreement_number_snapshot", sa.String(100)))
    op.alter_column("tax_invoice_lines", "proforma_invoice_line_id", nullable=True)


def downgrade() -> None:
    op.alter_column("tax_invoice_lines", "proforma_invoice_line_id", nullable=False)
    op.drop_column("tax_invoices", "agreement_number_snapshot")
    op.drop_column("loas", "agreement_number")
