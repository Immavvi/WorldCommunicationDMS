"""vendor payments against purchase orders

Revision ID: h29c4d8a0f661
Revises: h28b3c7f9e55b
Create Date: 2026-12-30
"""

import sqlalchemy as sa
from alembic import op

revision = "h29c4d8a0f661"
down_revision = "h28b3c7f9e55b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "vendor_payments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "purchase_order_id", sa.Uuid(), sa.ForeignKey("purchase_orders.id"), nullable=False
        ),
        sa.Column("amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("paid_on", sa.Date(), nullable=False),
        sa.Column("payment_mode", sa.String(20), nullable=False),
        sa.Column("reference", sa.String(100)),
        sa.Column("notes", sa.String(500)),
        sa.Column("status", sa.String(10), server_default="ACTIVE", nullable=False),
        sa.Column("void_reason", sa.String(500)),
        sa.Column("voided_at", sa.DateTime(timezone=True)),
        sa.Column("voided_by_user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("created_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("amount > 0", name="ck_vendor_payments_amount"),
        sa.CheckConstraint(
            "payment_mode IN ('BANK_TRANSFER','NEFT','RTGS','IMPS','UPI','CHEQUE','CASH','OTHER')",
            name="ck_vendor_payments_mode",
        ),
        sa.CheckConstraint("status IN ('ACTIVE','VOID')", name="ck_vendor_payments_status"),
    )
    op.create_index("ix_vendor_payments_po", "vendor_payments", ["purchase_order_id"])


def downgrade() -> None:
    op.drop_index("ix_vendor_payments_po", table_name="vendor_payments")
    op.drop_table("vendor_payments")
