"""allow one GSTIN to be registered against several railway divisions

Revision ID: h20u0d5e8bc9
Revises: h20t9c4d7ab8
Create Date: 2026-12-17
"""

from alembic import op

revision = "h20u0d5e8bc9"
down_revision = "h20t9c4d7ab8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("uq_gst_registrations_gstin", "gst_registrations", type_="unique")
    op.create_index(
        "uq_gst_registrations_gstin",
        "gst_registrations",
        ["gstin"],
        unique=True,
        postgresql_where="railway_division_id IS NULL",
    )
    op.create_index(
        "uq_gst_registrations_division_gstin",
        "gst_registrations",
        ["railway_division_id", "gstin"],
        unique=True,
        postgresql_where="railway_division_id IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_index("uq_gst_registrations_division_gstin", "gst_registrations")
    op.drop_index("uq_gst_registrations_gstin", "gst_registrations")
    op.create_unique_constraint("uq_gst_registrations_gstin", "gst_registrations", ["gstin"])
