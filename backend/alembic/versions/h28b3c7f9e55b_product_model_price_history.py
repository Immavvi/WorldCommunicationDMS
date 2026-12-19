"""product model price history (replaces the single price column)

Revision ID: h28b3c7f9e55b
Revises: h27a2b6e8d44a
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h28b3c7f9e55b"
down_revision = "h27a2b6e8d44a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "product_model_prices",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "product_model_id", sa.Uuid(), sa.ForeignKey("product_models.id"), nullable=False
        ),
        sa.Column("price", sa.Numeric(18, 2), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(500)),
        sa.Column("created_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("price >= 0", name="ck_model_price_non_negative"),
        sa.UniqueConstraint("product_model_id", "effective_from", name="uq_model_price_date"),
    )
    op.create_index(
        "ix_product_model_prices_product_model_id", "product_model_prices", ["product_model_id"]
    )
    bind = op.get_bind()
    if bind.scalar(sa.text("SELECT count(*) FROM product_models WHERE price IS NOT NULL")):
        raise RuntimeError("Refusing to drop product_models.price: it holds prices to migrate.")
    op.drop_column("product_models", "price")


def downgrade() -> None:
    op.add_column("product_models", sa.Column("price", sa.Numeric(18, 2), nullable=True))
    op.drop_index("ix_product_model_prices_product_model_id", table_name="product_model_prices")
    op.drop_table("product_model_prices")
