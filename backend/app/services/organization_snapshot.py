"""Company address for document headers, captured into each document's organization snapshot."""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.document_engine.formatting import address_text
from app.models.master_data import OrganizationAddress


async def organization_address_text(session: AsyncSession, organization_id: UUID | None):
    """Registered (else default/any active) address of the organization as one line."""
    if organization_id is None:
        return None
    rows = list(
        await session.scalars(
            select(OrganizationAddress).where(
                OrganizationAddress.organization_id == organization_id,
                OrganizationAddress.is_active.is_(True),
            )
        )
    )
    if not rows:
        return None
    rows.sort(key=lambda row: (row.address_type != "REGISTERED", not row.is_default))
    best = rows[0]
    fields = (
        "address_line_1", "address_line_2", "city", "district", "state", "postal_code", "country"
    )
    return address_text({name: getattr(best, name) for name in fields})


async def with_address(session: AsyncSession, snapshot: dict, organization_id: UUID | None):
    """Adds the company address to an organization snapshot so history keeps it."""
    return {**snapshot, "address": await organization_address_text(session, organization_id)}
