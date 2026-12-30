from uuid import UUID

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_roles
from app.db.session import DB_SESSION
from app.models.auth import User
from app.schemas.vendor_payments import (
    PoPaymentsResponse,
    ProjectCostRow,
    VendorPaymentCreate,
    VendorPaymentResponse,
    VendorPaymentVoid,
)
from app.services.bootstrap_service import SUPER_ADMIN_ROLE
from app.services.vendor_payment_service import VendorPaymentService

router = APIRouter(tags=["vendor-payments"])
Finance = Depends(require_roles(SUPER_ADMIN_ROLE))


def get_service(session: AsyncSession = DB_SESSION) -> VendorPaymentService:
    return VendorPaymentService(session)


@router.get("/purchase-orders/{po_id}/payments", response_model=PoPaymentsResponse)
async def list_po_payments(
    po_id: UUID, _: User = Finance, service: VendorPaymentService = Depends(get_service)
):
    return await service.list_for_po(po_id)


@router.post(
    "/purchase-orders/{po_id}/payments",
    response_model=VendorPaymentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def record_po_payment(
    po_id: UUID,
    payload: VendorPaymentCreate,
    user: User = Finance,
    service: VendorPaymentService = Depends(get_service),
):
    return await service.record(po_id, payload.model_dump(), user.id)


@router.post(
    "/purchase-orders/{po_id}/payments/{payment_id}/void", response_model=VendorPaymentResponse
)
async def void_po_payment(
    po_id: UUID,
    payment_id: UUID,
    payload: VendorPaymentVoid,
    user: User = Finance,
    service: VendorPaymentService = Depends(get_service),
):
    return await service.void(po_id, payment_id, payload.reason, user.id)


@router.get("/finance/project-costs", response_model=list[ProjectCostRow])
async def project_costs(_: User = Finance, service: VendorPaymentService = Depends(get_service)):
    return await service.project_costs()
