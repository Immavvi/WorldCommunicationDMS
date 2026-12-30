import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class VendorPayment(Base):
    """Money paid to a vendor against a purchase order. Never deleted; mistakes are voided."""

    __tablename__ = "vendor_payments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_vendor_payments_amount"),
        CheckConstraint(
            "payment_mode IN ('BANK_TRANSFER','NEFT','RTGS','IMPS','UPI','CHEQUE','CASH','OTHER')",
            name="ck_vendor_payments_mode",
        ),
        CheckConstraint("status IN ('ACTIVE','VOID')", name="ck_vendor_payments_status"),
        Index("ix_vendor_payments_po", "purchase_order_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    purchase_order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("purchase_orders.id"))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    paid_on: Mapped[date] = mapped_column(Date)
    payment_mode: Mapped[str] = mapped_column(String(20))
    reference: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE", server_default="ACTIVE")
    void_reason: Mapped[str | None] = mapped_column(String(500))
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    voided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_by_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
