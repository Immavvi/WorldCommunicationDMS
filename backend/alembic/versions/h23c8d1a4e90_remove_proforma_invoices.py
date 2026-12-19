"""remove the Proforma Invoice concept

General-customer tax invoices now bill dispatched challan lines directly, so the proforma
tables, the tax-invoice line link to them and the PI numbering series are dropped.

Revision ID: h23c8d1a4e90
Revises: h21a6d1e4fbc
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h23c8d1a4e90"
down_revision = "h21a6d1e4fbc"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    pi_count = bind.scalar(sa.text("SELECT count(*) FROM proforma_invoices"))
    linked = bind.scalar(
        sa.text(
            "SELECT count(*) FROM tax_invoice_lines WHERE proforma_invoice_line_id IS NOT NULL"
        )
    )
    if pi_count or linked:
        raise RuntimeError(
            "Refusing to drop proforma data: "
            f"{pi_count} proforma invoice(s) and {linked} linked invoice line(s) exist."
        )
    op.drop_index("ix_tax_invoice_lines_pi_line", table_name="tax_invoice_lines")
    for foreign_key in sa.inspect(bind).get_foreign_keys("tax_invoice_lines"):
        if foreign_key["constrained_columns"] == ["proforma_invoice_line_id"]:
            op.drop_constraint(foreign_key["name"], "tax_invoice_lines", type_="foreignkey")
    for column in ("proforma_invoice_line_id", "pi_number_snapshot", "pi_date_snapshot"):
        op.drop_column("tax_invoice_lines", column)
    op.drop_table("proforma_invoice_lines")
    op.drop_table("proforma_invoices")
    op.execute("DELETE FROM numbering_series WHERE document_type = 'PROFORMA_INVOICE'")


def downgrade() -> None:
    raise RuntimeError("Removing the Proforma Invoice concept cannot be reversed automatically.")
