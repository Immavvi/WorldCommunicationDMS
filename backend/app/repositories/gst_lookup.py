from datetime import date
from uuid import UUID

from sqlalchemy import case, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.master_data import GstRegistration, RailwayDivision


async def find_customer_gst(
    session: AsyncSession,
    *,
    party_id: UUID,
    on_date: date,
    state_code: str | None = None,
    railway: bool = False,
    zone_id: UUID | None = None,
):
    """Customer GSTIN for a document.

    Railway documents use the GSTIN registered against the railway zone (NFR, SER, ...), the
    one for the address state when the zone holds several, and never any other zone's.
    Other customers use their own registrations, preferring the address state.
    """
    if railway and zone_id is None:
        return None
    owner = (
        GstRegistration.railway_zone_id == zone_id
        if railway
        else GstRegistration.party_id == party_id
    )
    return await session.scalar(
        select(GstRegistration)
        .where(
            owner,
            GstRegistration.is_active.is_(True),
            GstRegistration.effective_from <= on_date,
            or_(GstRegistration.effective_to.is_(None), GstRegistration.effective_to >= on_date),
        )
        .order_by(
            case((GstRegistration.state_code == state_code, 0), else_=1),
            GstRegistration.is_default.desc(),
            GstRegistration.effective_from.desc(),
        )
    )


async def zone_of_division(session: AsyncSession, division_id: UUID | None) -> UUID | None:
    if division_id is None:
        return None
    return await session.scalar(
        select(RailwayDivision.zone_id).where(RailwayDivision.id == division_id)
    )
