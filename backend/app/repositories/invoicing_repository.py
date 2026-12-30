from datetime import date
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.auth import AuditLog
from app.models.dispatch import SupplyChallan, SupplyChallanLine
from app.models.invoicing import TaxInvoice, TaxInvoiceLine
from app.models.master_data import (
    BankAccount,
    GstRegistration,
    HsnCode,
    Organization,
    Party,
    PartyRole,
    RailwayAuthority,
    TermsConditionSet,
    TermsConditionVersion,
)
from app.models.payments import CustomerPayment, PaymentAllocation
from app.repositories.gst_lookup import find_customer_gst

COMMITTED_INVOICE_STATUSES = ("APPROVED", "ISSUED")


class InvoicingRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def save(self, record):
        self.session.add(record)
        await self.session.flush()
        return record

    async def get(self, model, record_id: UUID):
        statement = select(model).where(model.id == record_id)
        if model is Party:
            statement = statement.options(selectinload(Party.roles))
        if model is RailwayAuthority:
            statement = statement.options(selectinload(RailwayAuthority.roles))
        if model is TermsConditionVersion:
            statement = statement.options(selectinload(TermsConditionVersion.terms_set))
        return await self.session.scalar(statement)

    async def get_invoice(self, invoice_id: UUID):
        return await self.session.scalar(
            select(TaxInvoice)
            .options(selectinload(TaxInvoice.lines))
            .where(TaxInvoice.id == invoice_id)
        )

    async def list_invoices(self, *, deleted: bool = False):
        result = await self.session.scalars(
            select(TaxInvoice)
            .options(selectinload(TaxInvoice.lines))
            .where(
                TaxInvoice.deleted_at.is_not(None) if deleted else TaxInvoice.deleted_at.is_(None)
            )
            .order_by(TaxInvoice.created_at.desc())
        )
        return list(result.unique())

    async def eligible_challan_lines(self, project_id: UUID | None = None):
        statement = (
            select(SupplyChallanLine, SupplyChallan)
            .join(SupplyChallan)
            .where(SupplyChallan.status.in_(("DISPATCHED", "DELIVERED", "ACKNOWLEDGED")))
            .order_by(SupplyChallan.challan_date.desc(), SupplyChallanLine.line_number)
        )
        if project_id:
            statement = statement.where(SupplyChallan.project_id == project_id)
        return (await self.session.execute(statement)).all()

    async def invoiced_quantity(
        self, challan_line_id: UUID, exclude_invoice_id: UUID | None = None
    ):
        statement = (
            select(func.coalesce(func.sum(TaxInvoiceLine.invoiced_quantity), 0))
            .join(TaxInvoice)
            .where(
                TaxInvoiceLine.supply_challan_line_id == challan_line_id,
                TaxInvoice.status.in_(COMMITTED_INVOICE_STATUSES),
            )
        )
        if exclude_invoice_id:
            statement = statement.where(TaxInvoice.id != exclude_invoice_id)
        return await self.session.scalar(statement)

    async def billed_taxable_for_loa(self, loa_id: UUID, exclude_invoice_id: UUID | None = None):
        """Taxable value of all non-cancelled tax invoices raised against the LOA."""
        statement = select(func.coalesce(func.sum(TaxInvoice.taxable_amount), 0)).where(
            TaxInvoice.loa_id == loa_id, TaxInvoice.status != "CANCELLED"
        )
        if exclude_invoice_id:
            statement = statement.where(TaxInvoice.id != exclude_invoice_id)
        return await self.session.scalar(statement)

    async def live_payment_count(self, invoice_id: UUID) -> int:
        """Payments (draft or confirmed) still allocated to the invoice."""
        return await self.session.scalar(
            select(func.count(PaymentAllocation.id))
            .join(CustomerPayment, CustomerPayment.id == PaymentAllocation.payment_id)
            .where(
                PaymentAllocation.tax_invoice_id == invoice_id,
                CustomerPayment.status.in_(("DRAFT", "CONFIRMED")),
            )
        )

    async def lock_challan_lines(self, ids: list[UUID]):
        await self.session.scalars(
            select(SupplyChallanLine.id).where(SupplyChallanLine.id.in_(ids)).with_for_update()
        )

    async def customer_gst(
        self,
        party_id: UUID,
        on_date: date,
        state_code: str | None = None,
        railway: bool = False,
        division_id: UUID | None = None,
    ):
        return await find_customer_gst(
            self.session,
            party_id=party_id,
            on_date=on_date,
            state_code=state_code,
            railway=railway,
            division_id=division_id,
        )


    async def railway_customer_id(self):
        """The single active Railway-scope customer party, or None when not unambiguous."""
        ids = list(
            await self.session.scalars(
                select(Party.id)
                .join(PartyRole)
                .where(
                    Party.is_active,
                    Party.business_scope == "RAILWAY",
                    PartyRole.role == "CUSTOMER",
                )
            )
        )
        return ids[0] if len(ids) == 1 else None

    async def default_organization(self):
        return await self.session.scalar(
            select(Organization).where(Organization.is_active).order_by(Organization.created_at)
        )

    async def organization_gst(self, organization_id: UUID, on_date: date):
        return await self.session.scalar(
            select(GstRegistration)
            .where(
                GstRegistration.organization_id == organization_id,
                GstRegistration.is_active,
                GstRegistration.effective_from <= on_date,
                GstRegistration.effective_to.is_(None) | (GstRegistration.effective_to >= on_date),
            )
            .order_by(GstRegistration.effective_from.desc())
        )

    async def default_bank(self, organization_id: UUID):
        return await self.session.scalar(
            select(BankAccount)
            .where(BankAccount.organization_id == organization_id, BankAccount.is_active)
            .order_by(BankAccount.is_default.desc(), BankAccount.created_at)
        )

    async def latest_terms(self, context: str):
        return await self.session.scalar(
            select(TermsConditionVersion)
            .join(TermsConditionSet)
            .where(TermsConditionSet.context == context, TermsConditionSet.is_active)
            .order_by(TermsConditionVersion.version.desc())
            .options(selectinload(TermsConditionVersion.terms_set))
        )

    async def hsn_by_code(self, code: str):
        return await self.session.scalar(select(HsnCode).where(HsnCode.code == code))

    def audit(self, actor_id, action, entity_type, entity_id, old=None, new=None, reason=None):
        self.session.add(
            AuditLog(
                actor_user_id=actor_id,
                action=action,
                entity_type=entity_type,
                entity_id=str(entity_id),
                old_value=old,
                new_value=new,
                reason=reason,
            )
        )
