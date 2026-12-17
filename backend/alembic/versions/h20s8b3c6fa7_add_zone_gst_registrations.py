"""allow GST registrations to belong to a railway zone

Revision ID: h20s8b3c6fa7
Revises: h20r7a2b5e96
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20s8b3c6fa7"
down_revision = "h20r7a2b5e96"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "gst_registrations",
        sa.Column("railway_zone_id", sa.Uuid(), sa.ForeignKey("railway_zones.id")),
    )
    op.drop_constraint("ck_gst_registrations_single_owner", "gst_registrations", type_="check")
    op.create_check_constraint(
        "ck_gst_registrations_single_owner",
        "gst_registrations",
        "(CASE WHEN organization_id IS NOT NULL THEN 1 ELSE 0 END) "
        "+ (CASE WHEN party_id IS NOT NULL THEN 1 ELSE 0 END) "
        "+ (CASE WHEN railway_zone_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
    )


def downgrade() -> None:
    op.drop_constraint("ck_gst_registrations_single_owner", "gst_registrations", type_="check")
    op.create_check_constraint(
        "ck_gst_registrations_single_owner",
        "gst_registrations",
        "(organization_id IS NOT NULL AND party_id IS NULL) OR "
        "(organization_id IS NULL AND party_id IS NOT NULL)",
    )
    op.drop_column("gst_registrations", "railway_zone_id")
