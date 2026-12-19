"""product catalogue: category HSN, model category and price

Revision ID: h26f1a5d7c339
Revises: h25e0f4c6b228
Create Date: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision = "h26f1a5d7c339"
down_revision = "h25e0f4c6b228"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("product_categories", sa.Column("hsn_code_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_product_categories_hsn", "product_categories", "hsn_codes", ["hsn_code_id"], ["id"]
    )
    op.add_column("product_models", sa.Column("category_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_product_models_category",
        "product_models",
        "product_categories",
        ["category_id"],
        ["id"],
    )
    op.add_column("product_models", sa.Column("price", sa.Numeric(18, 2), nullable=True))


def downgrade() -> None:
    op.drop_column("product_models", "price")
    op.drop_constraint("fk_product_models_category", "product_models", type_="foreignkey")
    op.drop_column("product_models", "category_id")
    op.drop_constraint("fk_product_categories_hsn", "product_categories", type_="foreignkey")
    op.drop_column("product_categories", "hsn_code_id")
