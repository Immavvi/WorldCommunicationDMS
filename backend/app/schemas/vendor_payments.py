from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

PAYMENT_MODE = "^(BANK_TRANSFER|NEFT|RTGS|IMPS|UPI|CHEQUE|CASH|OTHER)$"


class VendorPaymentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount: Decimal = Field(gt=0, max_digits=18, decimal_places=2)
    paid_on: date
    payment_mode: str = Field(pattern=PAYMENT_MODE)
    reference: str | None = Field(default=None, max_length=100)
    notes: str | None = Field(default=None, max_length=500)


class VendorPaymentVoid(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=3, max_length=500)


class VendorPaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    amount: Decimal
    paid_on: date
    payment_mode: str
    reference: str | None
    notes: str | None
    status: str
    void_reason: str | None
    created_at: datetime


class PoPaymentsResponse(BaseModel):
    po_total: Decimal
    paid: Decimal
    payable: Decimal
    payments: list[VendorPaymentResponse]


class CostPurchaseOrder(BaseModel):
    po_id: UUID
    po_number: str
    po_date: date
    status: str
    vendor: str
    taxable: Decimal
    gst: Decimal
    total: Decimal
    paid: Decimal
    payable: Decimal


class ProjectCostRow(BaseModel):
    project_id: UUID
    project: str
    loa_id: UUID | None
    loa_number: str | None
    purchase_taxable: Decimal
    purchase_gst: Decimal
    purchase_total: Decimal
    paid: Decimal
    payable: Decimal
    billed_taxable: Decimal
    margin: Decimal
    purchase_orders: list[CostPurchaseOrder]
