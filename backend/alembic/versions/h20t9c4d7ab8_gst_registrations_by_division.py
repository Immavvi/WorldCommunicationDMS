"""register Railway GSTINs against a division instead of a zone

Revision ID: h20t9c4d7ab8
Revises: h20s8b3c6fa7
Create Date: 2026-12-17
"""

import sqlalchemy as sa

from alembic import op

revision = "h20t9c4d7ab8"
down_revision = "h20s8b3c6fa7"
branch_labels = None
depends_on = None

OWNER_CHECK = (
    "(CASE WHEN organization_id IS NOT NULL THEN 1 ELSE 0 END) "
    "+ (CASE WHEN party_id IS NOT NULL THEN 1 ELSE 0 END) "
    "+ (CASE WHEN {column} IS NOT NULL THEN 1 ELSE 0 END) = 1"
)


def upgrade() -> None:
    op.drop_constraint("ck_gst_registrations_single_owner", "gst_registrations", type_="check")
    op.drop_column("gst_registrations", "railway_zone_id")
    op.add_column(
        "gst_registrations",
        sa.Column("railway_division_id", sa.Uuid(), sa.ForeignKey("railway_divisions.id")),
    )
    op.create_check_constraint(
        "ck_gst_registrations_single_owner",
        "gst_registrations",
        OWNER_CHECK.format(column="railway_division_id"),
    )


def downgrade() -> None:
    op.drop_constraint("ck_gst_registrations_single_owner", "gst_registrations", type_="check")
    op.drop_column("gst_registrations", "railway_division_id")
    op.add_column(
        "gst_registrations",
        sa.Column("railway_zone_id", sa.Uuid(), sa.ForeignKey("railway_zones.id")),
    )
    op.create_check_constraint(
        "ck_gst_registrations_single_owner",
        "gst_registrations",
        OWNER_CHECK.format(column="railway_zone_id"),
    )
