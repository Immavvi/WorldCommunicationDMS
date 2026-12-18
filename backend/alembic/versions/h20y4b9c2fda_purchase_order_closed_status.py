"""Allow the CLOSED purchase order status

Revision ID: h20y4b9c2fda
Revises: h20x3a8b1efc
Create Date: 2026-12-18
"""

from alembic import op

revision = "h20y4b9c2fda"
down_revision = "h20x3a8b1efc"
branch_labels = None
depends_on = None

BEFORE = (
    "status IN ('DRAFT','SUBMITTED','APPROVED','ISSUED',"
    "'PARTIALLY_FULFILLED','FULFILLED','REJECTED','CANCELLED')"
)
AFTER = (
    "status IN ('DRAFT','SUBMITTED','APPROVED','ISSUED',"
    "'PARTIALLY_FULFILLED','FULFILLED','CLOSED','REJECTED','CANCELLED')"
)


def upgrade() -> None:
    op.drop_constraint("ck_purchase_order_status", "purchase_orders", type_="check")
    op.create_check_constraint("ck_purchase_order_status", "purchase_orders", AFTER)


def downgrade() -> None:
    op.drop_constraint("ck_purchase_order_status", "purchase_orders", type_="check")
    op.create_check_constraint("ck_purchase_order_status", "purchase_orders", BEFORE)
