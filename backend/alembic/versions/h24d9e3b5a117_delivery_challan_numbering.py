"""delivery challan numbering per Railway division

Adds the official division short code and a per-division challan counter, a PO reference on
challans, and re-bases the general (non-Railway) challan series to WC/DC/GEN/NN.

Revision ID: h24d9e3b5a117
Revises: h23c8d1a4e90
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h24d9e3b5a117"
down_revision = "h23c8d1a4e90"
branch_labels = None
depends_on = None

# Railway Board order of 17.07.2023 (standardised division codes).
SHORT_CODES = {
    "ADRA": "ADRA",
    "CHAKRADHARPUR": "CKP",
    "KGP": "KGP",
    "KIR": "KIR",
    "RAIPUR": "R",
}


def upgrade() -> None:
    op.add_column("railway_divisions", sa.Column("short_code", sa.String(10), nullable=True))
    op.add_column(
        "railway_divisions",
        sa.Column("challan_next_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.create_unique_constraint(
        "uq_railway_divisions_short_code", "railway_divisions", ["short_code"]
    )
    op.add_column(
        "supply_challans", sa.Column("purchase_order_reference", sa.String(100), nullable=True)
    )
    bind = op.get_bind()
    for code, short in SHORT_CODES.items():
        bind.execute(
            sa.text(
                "UPDATE railway_divisions SET short_code=:s WHERE code=:c AND short_code IS NULL"
            ),
            {"s": short, "c": code},
        )
    if not bind.scalar(sa.text("SELECT count(*) FROM supply_challans")):
        bind.execute(
            sa.text(
                "UPDATE numbering_series SET prefix='WC/DC/GEN/', padding=2, next_number=1 "
                "WHERE document_type='SUPPLY_CHALLAN'"
            )
        )


def downgrade() -> None:
    op.drop_column("supply_challans", "purchase_order_reference")
    op.drop_constraint("uq_railway_divisions_short_code", "railway_divisions", type_="unique")
    op.drop_column("railway_divisions", "challan_next_number")
    op.drop_column("railway_divisions", "short_code")
