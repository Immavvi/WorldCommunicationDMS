"""deductions on payment allocations

A customer such as Railways may pay less than the bill after cutting taxes and recoveries.
The cut amount is stored on the allocation so the invoice can be settled without pretending
the money was received.

Revision ID: h32f7a1d4c993
Revises: h31e6f0c3b882
Create Date: 2026-12-30
"""

import sqlalchemy as sa

from alembic import op

revision = "h32f7a1d4c993"
down_revision = "h31e6f0c3b882"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "payment_allocations",
        sa.Column("deducted_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
    )
    op.add_column("payment_allocations", sa.Column("deduction_note", sa.String(500)))
    op.create_check_constraint(
        "ck_payment_allocations_deduction", "payment_allocations", "deducted_amount >= 0"
    )


def downgrade() -> None:
    op.drop_constraint("ck_payment_allocations_deduction", "payment_allocations", type_="check")
    op.drop_column("payment_allocations", "deduction_note")
    op.drop_column("payment_allocations", "deducted_amount")
