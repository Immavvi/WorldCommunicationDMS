from typing import Any
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.auth import AuditLog, User
from app.models.master_data import (
    Organization,
    Party,
    ProductModelPrice,
    RailwayAuthority,
    TaxRateSet,
    TermsConditionVersion,
)


class MasterDataRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list(self, model, *, offset: int, limit: int, active: bool | None):
        statement = select(model).order_by(model.created_at.desc()).offset(offset).limit(limit)
        if model in {Party, RailwayAuthority}:
            statement = statement.options(selectinload(model.roles))
        if model is TaxRateSet:
            statement = statement.options(selectinload(TaxRateSet.components))
        if active is not None:
            statement = statement.where(model.is_active == active)
        return list(await self.session.scalars(statement))

    async def count(self, model, *, active: bool | None) -> int:
        statement = select(func.count()).select_from(model)
        if active is not None:
            statement = statement.where(model.is_active == active)
        return (await self.session.scalar(statement)) or 0

    async def get(self, model, record_id: UUID):
        statement = select(model).where(model.id == record_id)
        if model in {Party, RailwayAuthority}:
            statement = statement.options(selectinload(model.roles))
        if model is TaxRateSet:
            statement = statement.options(selectinload(TaxRateSet.components))
        return await self.session.scalar(statement)

    async def find_by_code(self, model, code: str):
        if not hasattr(model, "code"):
            return None
        return await self.session.scalar(
            select(model).where(func.lower(model.code) == code.lower())
        )

    async def lock_organizations(self) -> list[Organization]:
        return list(
            await self.session.scalars(
                select(Organization).order_by(Organization.id).with_for_update()
            )
        )

    async def save(self, record):
        self.session.add(record)
        await self.session.flush()
        mapped_names = {attribute.key for attribute in record.__mapper__.column_attrs}
        timestamp_names = [name for name in ("created_at", "updated_at") if name in mapped_names]
        await self.session.refresh(record, attribute_names=timestamp_names)
        return record

    async def find_external_references(self, record) -> list[str]:
        target_table = record.__table__
        references: list[str] = []

        for table in target_table.metadata.tables.values():
            for foreign_key in table.foreign_keys:
                if foreign_key.column.table is not target_table:
                    continue

                if foreign_key.ondelete and foreign_key.ondelete.upper() == "CASCADE":
                    continue

                statement = (
                    select(func.count()).select_from(table).where(foreign_key.parent == record.id)
                )
                count = (await self.session.scalar(statement)) or 0

                if count:
                    references.append(f"{table.name}.{foreign_key.parent.name}")

        return references

    async def delete(self, record) -> None:
        await self.session.delete(record)
        await self.session.flush()

    def audit(
        self,
        *,
        actor_user_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        old_value: dict[str, Any] | None,
        new_value: dict[str, Any] | None,
    ) -> None:
        self.session.add(
            AuditLog(
                actor_user_id=actor_user_id,
                action=action,
                entity_type=entity_type,
                entity_id=str(entity_id),
                old_value=jsonable_encoder(old_value),
                new_value=jsonable_encoder(new_value),
            )
        )

    async def model_prices(self, model_id: UUID):
        return list(
            await self.session.execute(
                select(ProductModelPrice, User.display_name, User.email)
                .join(User, User.id == ProductModelPrice.created_by_user_id)
                .where(ProductModelPrice.product_model_id == model_id)
                .order_by(ProductModelPrice.effective_from.desc())
            )
        )

    async def current_model_prices(self, on_date):
        """The price in force on a date for every model that has one."""
        rows = await self.session.scalars(
            select(ProductModelPrice)
            .where(ProductModelPrice.effective_from <= on_date)
            .order_by(ProductModelPrice.effective_from)
        )
        return {row.product_model_id: row for row in rows}  # later dates overwrite earlier

    async def price_on(self, model_id: UUID, effective_from):
        return await self.session.scalar(
            select(ProductModelPrice).where(
                ProductModelPrice.product_model_id == model_id,
                ProductModelPrice.effective_from == effective_from,
            )
        )

    async def list_terms_versions(self, terms_set_id: UUID) -> list[TermsConditionVersion]:
        return list(
            await self.session.scalars(
                select(TermsConditionVersion)
                .where(TermsConditionVersion.terms_set_id == terms_set_id)
                .order_by(TermsConditionVersion.version.desc())
            )
        )
