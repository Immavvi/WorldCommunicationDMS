"""remove material receiving (GRN)

Drops the material receipt tables and the challan-to-receipt allocation table, the
PARTIALLY_FULFILLED / FULFILLED purchase order statuses and the GRN discrepancy alert rule.
Refuses to run when any receipt or allocation row exists, so no business record is lost
silently.

Revision ID: h30d5e9b2a771
Revises: h29c4d8a0f661
Create Date: 2026-12-30
"""

import sqlalchemy as sa

from alembic import op

revision = "h30d5e9b2a771"
down_revision = "h29c4d8a0f661"
branch_labels = None
depends_on = None

BEFORE = (
    "status IN ('DRAFT','SUBMITTED','APPROVED','ISSUED',"
    "'PARTIALLY_FULFILLED','FULFILLED','CLOSED','REJECTED','CANCELLED')"
)
AFTER = "status IN ('DRAFT','SUBMITTED','APPROVED','ISSUED','CLOSED','REJECTED','CANCELLED')"


def upgrade() -> None:
    bind = op.get_bind()
    for table in ("challan_receipt_allocations", "material_receipt_lines", "material_receipts"):
        if bind.execute(sa.text(f"SELECT count(*) FROM {table}")).scalar():
            raise RuntimeError(
                f"{table} still holds records; export or migrate them before removing receiving."
            )
    op.drop_table("challan_receipt_allocations")
    op.drop_table("material_receipt_lines")
    op.drop_table("material_receipts")
    op.execute(
        "UPDATE purchase_orders SET status='ISSUED' WHERE status IN "
        "('PARTIALLY_FULFILLED','FULFILLED')"
    )
    op.drop_constraint("ck_purchase_order_status", "purchase_orders", type_="check")
    op.create_check_constraint("ck_purchase_order_status", "purchase_orders", AFTER)
    op.execute("DELETE FROM alert_rules WHERE rule_type='GRN_DISCREPANCY'")


def downgrade() -> None:
    op.drop_constraint("ck_purchase_order_status", "purchase_orders", type_="check")
    op.create_check_constraint("ck_purchase_order_status", "purchase_orders", BEFORE)
    op.create_table(
        "material_receipts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("receipt_number", sa.String(50), nullable=False, unique=True),
        sa.Column(
            "purchase_order_id", sa.Uuid(), sa.ForeignKey("purchase_orders.id"), nullable=False
        ),
        sa.Column("vendor_party_id", sa.Uuid(), sa.ForeignKey("parties.id"), nullable=False),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("loa_id", sa.Uuid(), sa.ForeignKey("loas.id")),
        sa.Column("receipt_date", sa.Date(), nullable=False),
        sa.Column("vendor_invoice_reference", sa.String(255)),
        sa.Column("delivery_reference", sa.String(255)),
        sa.Column("receiving_location", sa.String(255), nullable=False),
        sa.Column("received_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("verified_by_user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column("verified_at", sa.DateTime(timezone=True)),
        sa.Column("remarks", sa.String(2000)),
        sa.Column("status", sa.String(20), nullable=False, server_default="DRAFT"),
        sa.Column("po_number_snapshot", sa.String(50), nullable=False),
        sa.Column("vendor_snapshot", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.CheckConstraint(
            "status IN ('DRAFT','RECEIVED','VERIFIED','CANCELLED')",
            name="ck_material_receipt_status",
        ),
    )
    op.create_index("ix_material_receipts_po", "material_receipts", ["purchase_order_id"])
    op.create_table(
        "material_receipt_lines",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "material_receipt_id",
            sa.Uuid(),
            sa.ForeignKey("material_receipts.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "purchase_order_line_id",
            sa.Uuid(),
            sa.ForeignKey("purchase_order_lines.id"),
            nullable=False,
        ),
        sa.Column("ordered_quantity_snapshot", sa.Numeric(18, 4), nullable=False),
        sa.Column("previously_accepted_snapshot", sa.Numeric(18, 4), nullable=False),
        sa.Column("quantity_received", sa.Numeric(18, 4), nullable=False),
        sa.Column("quantity_accepted", sa.Numeric(18, 4), nullable=False),
        sa.Column("quantity_short", sa.Numeric(18, 4), nullable=False, server_default="0"),
        sa.Column("quantity_damaged", sa.Numeric(18, 4), nullable=False, server_default="0"),
        sa.Column("quantity_rejected", sa.Numeric(18, 4), nullable=False, server_default="0"),
        sa.Column("quantity_excess", sa.Numeric(18, 4), nullable=False, server_default="0"),
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id")),
        sa.Column("description_snapshot", sa.String(2000), nullable=False),
        sa.Column("unit_snapshot", sa.String(100), nullable=False),
        sa.Column("remarks", sa.String(1000)),
        sa.UniqueConstraint(
            "material_receipt_id", "purchase_order_line_id", name="uq_receipt_po_line"
        ),
        sa.CheckConstraint(
            "quantity_received >= 0 AND quantity_accepted >= 0 AND quantity_short >= 0 AND "
            "quantity_damaged >= 0 AND quantity_rejected >= 0 AND quantity_excess >= 0",
            name="ck_receipt_line_quantities",
        ),
        sa.CheckConstraint(
            "quantity_received = quantity_accepted + quantity_damaged + quantity_rejected",
            name="ck_receipt_line_physical_total",
        ),
    )
    op.create_index(
        "ix_material_receipt_lines_po_line", "material_receipt_lines", ["purchase_order_line_id"]
    )
    op.create_table(
        "challan_receipt_allocations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "challan_line_id",
            sa.Uuid(),
            sa.ForeignKey("supply_challan_lines.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "material_receipt_line_id",
            sa.Uuid(),
            sa.ForeignKey("material_receipt_lines.id"),
            nullable=False,
        ),
        sa.Column("allocated_quantity", sa.Numeric(18, 4), nullable=False),
        sa.UniqueConstraint(
            "challan_line_id", "material_receipt_line_id", name="uq_challan_receipt_allocation"
        ),
        sa.CheckConstraint("allocated_quantity > 0", name="ck_challan_allocation_quantity"),
    )
    op.create_index(
        "ix_challan_allocations_receipt_line",
        "challan_receipt_allocations",
        ["material_receipt_line_id"],
    )
    op.execute(
        "INSERT INTO alert_rules (id, rule_type, severity, is_enabled) "
        "SELECT gen_random_uuid(), 'GRN_DISCREPANCY', 'HIGH', true "
        "WHERE NOT EXISTS (SELECT 1 FROM alert_rules WHERE rule_type='GRN_DISCREPANCY')"
    )
