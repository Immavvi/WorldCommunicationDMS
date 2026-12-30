"""remove procurement requirements

Drops the procurement requirement tables, the optional requirement links on purchase orders
and their lines, the printed requirement reference snapshot and the PR- numbering series.
Refuses to run when a requirement is still live (not CANCELLED) or any purchase order refers
to one, so no active business record is lost silently.

Revision ID: h31e6f0c3b882
Revises: h30d5e9b2a771
Create Date: 2026-12-30
"""

import sqlalchemy as sa

from alembic import op

revision = "h31e6f0c3b882"
down_revision = "h30d5e9b2a771"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    live = bind.execute(
        sa.text("SELECT count(*) FROM procurement_requirements WHERE status <> 'CANCELLED'")
    ).scalar()
    linked = bind.execute(
        sa.text(
            "SELECT count(*) FROM purchase_orders WHERE procurement_requirement_id IS NOT NULL "
            "OR procurement_requirement_number_snapshot IS NOT NULL"
        )
    ).scalar()
    if live or linked:
        raise RuntimeError(
            "Procurement requirements are still in use (live requirements or linked purchase "
            "orders); resolve them before removing the feature."
        )
    op.drop_column("purchase_order_lines", "requirement_line_id")
    op.drop_column("purchase_orders", "procurement_requirement_id")
    op.drop_column("purchase_orders", "procurement_requirement_number_snapshot")
    op.drop_table("procurement_requirement_lines")
    op.drop_table("procurement_requirements")
    op.execute("DELETE FROM numbering_series WHERE document_type='PROCUREMENT_REQUIREMENT'")


def downgrade() -> None:
    op.create_table(
        "procurement_requirements",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("requirement_number", sa.String(50), nullable=False, unique=True),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("loa_id", sa.Uuid(), sa.ForeignKey("loas.id")),
        sa.Column("requested_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("requirement_date", sa.Date(), nullable=False),
        sa.Column("required_by_date", sa.Date()),
        sa.Column("remarks", sa.String(2000)),
        sa.Column("status", sa.String(20), server_default="DRAFT", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','CANCELLED')",
            name="ck_procurement_requirement_status",
        ),
    )
    op.create_index(
        "ix_procurement_requirements_project", "procurement_requirements", ["project_id"]
    )
    op.create_table(
        "procurement_requirement_lines",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "requirement_id",
            sa.Uuid(),
            sa.ForeignKey("procurement_requirements.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("line_number", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Uuid(), sa.ForeignKey("products.id")),
        sa.Column("product_model_id", sa.Uuid(), sa.ForeignKey("product_models.id")),
        sa.Column("description", sa.String(2000), nullable=False),
        sa.Column("hsn_code_id", sa.Uuid(), sa.ForeignKey("hsn_codes.id")),
        sa.Column("unit_id", sa.Uuid(), sa.ForeignKey("units_of_measure.id"), nullable=False),
        sa.Column("required_quantity", sa.Numeric(18, 4), nullable=False),
        sa.Column("loa_item_id", sa.Uuid(), sa.ForeignKey("loa_items.id")),
        sa.Column("variation_line_id", sa.Uuid(), sa.ForeignKey("loa_variation_lines.id")),
        sa.Column("remarks", sa.String(1000)),
        sa.CheckConstraint(
            "required_quantity > 0", name="ck_procurement_requirement_line_quantity"
        ),
        sa.CheckConstraint(
            "NOT (loa_item_id IS NOT NULL AND variation_line_id IS NOT NULL)",
            name="ck_procurement_requirement_single_contract_source",
        ),
    )
    op.create_index(
        "ix_procurement_requirement_lines_requirement",
        "procurement_requirement_lines",
        ["requirement_id"],
    )
    op.add_column(
        "purchase_orders",
        sa.Column(
            "procurement_requirement_id",
            sa.Uuid(),
            sa.ForeignKey("procurement_requirements.id"),
        ),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("procurement_requirement_number_snapshot", sa.String(50)),
    )
    op.add_column(
        "purchase_order_lines",
        sa.Column(
            "requirement_line_id",
            sa.Uuid(),
            sa.ForeignKey("procurement_requirement_lines.id"),
        ),
    )
    op.execute(
        "INSERT INTO numbering_series (id, document_type, prefix, next_number, padding) "
        "SELECT gen_random_uuid(), 'PROCUREMENT_REQUIREMENT', 'PR-', 1, 6 "
        "WHERE NOT EXISTS (SELECT 1 FROM numbering_series "
        "WHERE document_type='PROCUREMENT_REQUIREMENT')"
    )
