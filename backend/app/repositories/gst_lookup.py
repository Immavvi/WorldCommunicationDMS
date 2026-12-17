from datetime import date
from uuid import UUID

from sqlalchemy import case, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.master_data import GstRegistration


async def find_customer_gst(
    session: AsyncSession,
    *,
    party_id: UUID | None,
    on_date: date,
    state_code: str | None = None,
    railway: bool = False,
    division_id: UUID | None = None,
):
    """Customer GSTIN for a document.

    Railway documents use the GSTIN registered against the railway division (KIR, ADRA, ...),
    the one for the address state when the division holds several, and never another division's.
    Other customers use their own registrations, preferring the address state.
    """
    if railway and division_id is None:
        return None
    owner = (
        GstRegistration.railway_division_id == division_id
        if railway
        else GstRegistration.party_id == party_id
    )
    record = await session.scalar(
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
    # The address state is known but this division holds no GSTIN for it: leave it blank
    # rather than print another state's GSTIN.
    if railway and state_code and record is not None and record.state_code != state_code:
        return None
    return record
