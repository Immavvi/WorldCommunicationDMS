from collections import defaultdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from app.core.errors import AppError
from app.core.number_words import inr_amount_in_words
from app.models.contracts import LoaItem, LoaVariationLine
from app.models.dispatch import SupplyChallan, SupplyChallanLine
from app.models.invoicing import TaxInvoice, TaxInvoiceLine
from app.models.master_data import (
    BankAccount,
    GstRegistration,
    Loa,
    Organization,
    Party,
    PartyAddress,
    PaymentTerm,
    Project,
    RailwayAuthority,
    RailwayAuthorityAddress,
    RailwayDivision,
    RailwayZone,
    TermsConditionVersion,
)
from app.repositories.invoicing_repository import InvoicingRepository
from app.repositories.procurement_repository import ProcurementRepository
from app.schemas.invoicing import (
    GeneralInvoiceCreate,
    InvoiceablePosition,
    InvoiceCreate,
    InvoiceHeader,
    RailwayInvoiceCreate,
    RailwayInvoiceLine,
)
from app.services.organization_snapshot import with_address
from app.services.rounding import rupee_round_off
from app.services.snapshot_service import (
    ADDRESS_FIELDS,
    contract_snapshot_values,
    money,
    snapshot,
)


def gst_snapshot(record):
    return {
        "gstin": record.gstin,
        "registered_name": record.registered_name,
        "state": record.state,
        "state_code": record.state_code,
        "effective_from": str(record.effective_from),
        "effective_to": str(record.effective_to) if record.effective_to else None,
    }


class InvoicingService:
    def __init__(self, repository: InvoicingRepository, numbering: ProcurementRepository):
        self.repository = repository
        self.numbering = numbering

    async def invoiceable_position(self, project_id: UUID | None = None):
        result = []
        for line, challan in await self.repository.eligible_challan_lines(project_id):
            previous = Decimal(await self.repository.invoiced_quantity(line.id))
            result.append(
                InvoiceablePosition(
                    supply_challan_line_id=line.id,
                    challan_number=challan.challan_number,
                    description=line.description_snapshot,
                    unit=line.unit_snapshot,
                    contract_origin="VARIATION"
                    if line.variation_line_id
                    else "ORIGINAL_LOA"
                    if line.loa_item_id
                    else None,
                    contractual_item_id=line.variation_line_id or line.loa_item_id,
                    dispatched_quantity=line.dispatched_quantity,
                    previously_invoiced_quantity=previous,
                    remaining_invoiceable_quantity=line.dispatched_quantity - previous,
                    sales_rate=await self._contract_rate(line.loa_item_id, line.variation_line_id),
                )
            )
        return result

    async def _contract_rate(self, loa_item_id, variation_line_id):
        if loa_item_id:
            return (await self._get(LoaItem, loa_item_id, "loa_item")).contractual_rate
        if variation_line_id:
            return (await self._get(LoaVariationLine, variation_line_id, "variation_line")).rate
        return None

    async def create(self, payload: InvoiceCreate, actor_id: UUID):
        return await self._create(payload, payload.lines, actor_id)

    async def create_railway(self, payload: RailwayInvoiceCreate, actor_id: UUID):
        """Railway invoice: LOA-driven, billed to the division's Sr.DSTE, shipped to a consignee."""
        loa = await self._get(Loa, payload.loa_id, "loa")
        project = await self._get(Project, loa.project_id, "project")
        if project.business_scope != "RAILWAY":
            raise AppError(
                422, "invalid_project_context", "The LOA's project must be a Railway project."
            )
        # Projects created from an uploaded LOA carry no customer; bill the Railway customer.
        customer_id = project.customer_party_id or await self.repository.railway_customer_id()
        if customer_id is None:
            raise AppError(
                422,
                "railway_customer_required",
                "Set a Customer on the project, or add exactly one active Railway customer "
                "in Master Data.",
            )
        bill = await self._get(
            RailwayAuthorityAddress, payload.bill_to_railway_address_id, "bill_to"
        )
        authority = await self._get(RailwayAuthority, bill.authority_id, "authority")
        loa_division = loa.railway_division_id or project.railway_division_id
        if loa_division and authority.division_id != loa_division:
            raise AppError(
                422,
                "authority_division_mismatch",
                "The bill-to authority must belong to the LOA's Railway division.",
            )
        organization = await self.repository.default_organization()
        gst = await self.repository.organization_gst(organization.id, payload.invoice_date)
        bank = await self.repository.default_bank(organization.id)
        if gst is None or bank is None:
            raise AppError(
                422,
                "organization_setup_incomplete",
                "The organization needs an active GST registration and bank account.",
            )
        terms = await self.repository.latest_terms("RAILWAY_INVOICE")
        header = InvoiceHeader(
            invoice_date=payload.invoice_date,
            project_id=project.id,
            loa_id=loa.id,
            customer_party_id=customer_id,
            business_scope="RAILWAY",
            railway_division_id=authority.division_id,
            railway_authority_id=authority.id,
            bill_to_railway_address_id=payload.bill_to_railway_address_id,
            ship_to_railway_address_id=payload.ship_to_railway_address_id
            or payload.bill_to_railway_address_id,
            organization_id=organization.id,
            gst_registration_id=gst.id,
            bank_account_id=bank.id,
            terms_version_id=terms.id if terms else None,
            place_of_supply_state=payload.place_of_supply_state,
            place_of_supply_state_code=payload.place_of_supply_state_code,
            notes=payload.notes,
            special_instructions=payload.special_instructions,
            round_off=payload.round_off,
        )
        return await self._create(header, payload.lines, actor_id)

    async def create_general(self, payload: GeneralInvoiceCreate, actor_id: UUID):
        """A general-customer invoice: typed lines, no project and no LOA."""
        terms = await self.repository.latest_terms("NON_RAILWAY")
        header = InvoiceHeader(
            invoice_date=payload.invoice_date,
            customer_party_id=payload.customer_party_id,
            business_scope="NON_RAILWAY",
            bill_to_party_address_id=payload.bill_to_party_address_id,
            ship_to_party_address_id=payload.ship_to_party_address_id
            or payload.bill_to_party_address_id,
            payment_term_id=payload.payment_term_id,
            terms_version_id=terms.id if terms else None,
            place_of_supply_state=payload.place_of_supply_state,
            place_of_supply_state_code=payload.place_of_supply_state_code,
            notes=payload.notes,
            special_instructions=payload.special_instructions,
            round_off=payload.round_off,
        )
        return await self._create(header, payload.lines, actor_id)

    async def _create(self, payload: InvoiceHeader, lines, actor_id: UUID):
        project = await self._optional(Project, payload.project_id)
        if project is None and payload.business_scope != "NON_RAILWAY":
            raise AppError(422, "project_required", "A Railway invoice needs a project.")
        if project and (
            project.customer_party_id not in (None, payload.customer_party_id)
            or project.business_scope != payload.business_scope
        ):
            raise AppError(
                422, "invalid_project_context", "Invoice customer and scope must match the project."
            )
        customer = await self._get(Party, payload.customer_party_id, "customer")
        if not any(role.role == "CUSTOMER" for role in customer.roles):
            raise AppError(422, "invalid_customer", "Selected party is not a customer.")
        loa = None
        if payload.loa_id:
            loa = await self._get(Loa, payload.loa_id, "loa")
            if project is None or loa.project_id != project.id:
                raise AppError(422, "invalid_loa", "LOA does not belong to the project.")
            if loa.status in ("CLOSED", "CANCELLED"):
                raise AppError(
                    422,
                    "loa_not_open",
                    f"LOA {loa.loa_number} is {loa.status} and cannot be billed.",
                )
        if payload.organization_id:
            organization = await self._get(Organization, payload.organization_id, "organization")
        else:
            organization = await self.repository.default_organization()
        if organization is None:
            raise AppError(422, "organization_setup_incomplete", "No organization is set up.")
        if payload.gst_registration_id:
            gst = await self._get(GstRegistration, payload.gst_registration_id, "gst_registration")
        else:
            gst = await self.repository.organization_gst(organization.id, payload.invoice_date)
        if gst is None:
            raise AppError(
                422,
                "organization_setup_incomplete",
                "The organization needs an active GST registration.",
            )
        if (
            gst.organization_id != organization.id
            or not gst.is_active
            or gst.effective_from > payload.invoice_date
            or (gst.effective_to and gst.effective_to < payload.invoice_date)
        ):
            raise AppError(
                422,
                "invalid_gst_registration",
                "Select an active organization GST registration effective on the invoice date.",
            )
        if payload.bank_account_id:
            bank = await self._get(BankAccount, payload.bank_account_id, "bank_account")
        else:
            bank = await self.repository.default_bank(organization.id)
        if bank is None:
            raise AppError(
                422, "organization_setup_incomplete", "The organization needs a bank account."
            )
        if bank.organization_id != organization.id or not bank.is_active:
            raise AppError(
                422,
                "invalid_bank_account",
                "Bank account must be active and belong to the organization.",
            )
        division, authority, bill_to, ship_to, ship_authority = await self._addresses(payload)
        zone = await self._optional(RailwayZone, project.railway_zone_id if project else None)
        contract_division = division or await self._optional(
            RailwayDivision,
            loa.railway_division_id
            if loa
            else (project.railway_division_id if project else None),
        )
        state = payload.place_of_supply_state or ship_to.state
        state_code = payload.place_of_supply_state_code or ship_to.state_code
        if not state or not state_code:
            raise AppError(
                422,
                "place_of_supply_required",
                "Place-of-supply state and state code are required when address data "
                "is incomplete.",
            )
        automatic_mode = "INTRA_STATE" if gst.state_code == state_code else "INTER_STATE"
        if payload.tax_mode and payload.tax_mode != automatic_mode:
            raise AppError(
                422,
                "tax_mode_conflict",
                "Selected tax mode conflicts with unambiguous GST and place-of-supply states.",
            )
        tax_mode = automatic_mode
        payment = await self._optional(PaymentTerm, payload.payment_term_id)
        terms = await self._optional(TermsConditionVersion, payload.terms_version_id)
        if terms and terms.terms_set.context not in {
            "INVOICE",
            "RAILWAY_INVOICE",
            "RAILWAY",
            "NON_RAILWAY",
            "GENERAL",
        }:
            raise AppError(
                422, "invalid_terms_context", "Selected terms are not valid for a Tax Invoice."
            )
        customer_gst = await self.repository.customer_gst(
            customer.id,
            payload.invoice_date,
            bill_to.state_code,
            payload.business_scope == "RAILWAY",
            contract_division.id if contract_division else None,
        )
        invoice = TaxInvoice(
            invoice_number=await self.numbering.next_number("TAX_INVOICE"),
            created_by_user_id=actor_id,
            tax_mode=tax_mode,
            place_of_supply_state=state,
            place_of_supply_state_code=state_code,
            due_date=payload.invoice_date + timedelta(days=payment.due_days)
            if payment and payment.due_days is not None
            else None,
            organization_snapshot=await with_address(
                self.repository.session,
                snapshot(
                    organization, ("code", "legal_name", "trade_name", "pan", "email", "phone")
                ),
                organization.id,
            ),
            organization_gst_snapshot=gst_snapshot(gst),
            customer_snapshot=snapshot(
                customer, ("code", "legal_name", "trade_name", "pan", "email", "phone")
            ),
            customer_gst_snapshot=gst_snapshot(customer_gst) if customer_gst else None,
            division_snapshot=snapshot(division, ("code", "name")) if division else None,
            authority_snapshot=snapshot(
                authority, ("code", "name", "designation", "email", "phone")
            )
            if authority
            else None,
            bill_to_snapshot=snapshot(bill_to, ADDRESS_FIELDS),
            ship_to_snapshot=snapshot(ship_to, ADDRESS_FIELDS)
            | (
                {"consignee": snapshot(ship_authority, ("code", "name", "designation"))}
                if ship_authority
                else {}
            ),
            place_of_supply_snapshot={
                "state": state,
                "state_code": state_code,
                "tax_mode": tax_mode,
            },
            bank_snapshot=snapshot(
                bank,
                (
                    "account_name",
                    "bank_name",
                    "branch_name",
                    "account_number",
                    "account_type",
                    "ifsc",
                    "swift",
                ),
            ),
            payment_terms_snapshot=snapshot(payment, ("code", "name", "description", "due_days"))
            if payment
            else None,
            terms_snapshot={
                "id": str(terms.id),
                "version": terms.version,
                "content": terms.content,
                "effective_from": str(terms.effective_from),
            }
            if terms
            else None,
            agreement_number_snapshot=loa.agreement_number if loa else None,
            **contract_snapshot_values(project, loa, zone, contract_division),
            organization_id=organization.id,
            gst_registration_id=gst.id,
            bank_account_id=bank.id,
            **payload.model_dump(
                exclude={
                    "lines",
                    "tax_mode",
                    "place_of_supply_state",
                    "place_of_supply_state_code",
                    "organization_id",
                    "gst_registration_id",
                    "bank_account_id",
                }
            ),
        )
        invoice.lines = [
            await self._manual_line(invoice, number, item, loa)
            if isinstance(item, RailwayInvoiceLine)
            else await self._line(invoice, number, item)
            for number, item in enumerate(lines, 1)
        ]
        self._totals(invoice, payload.round_off)
        await self._check_loa_limit(invoice, loa)
        await self.repository.save(invoice)
        self.repository.audit(
            actor_id,
            "assign_number",
            "tax_invoice",
            invoice.id,
            new={"invoice_number": invoice.invoice_number},
        )
        self.repository.audit(
            actor_id,
            "create",
            "tax_invoice",
            invoice.id,
            new={"grand_total": str(invoice.grand_total)},
        )
        return await self.repository.get_invoice(invoice.id)

    async def update_line(self, invoice_id, line_id, payload, actor_id):
        invoice = await self._invoice(invoice_id)
        if invoice.status != "DRAFT":
            raise AppError(409, "invoice_not_draft", "Only draft invoice lines can be edited.")
        line = next((candidate for candidate in invoice.lines if candidate.id == line_id), None)
        if line is None:
            raise AppError(404, "invoice_line_not_found", "Invoice line does not exist.")
        if line.supply_challan_line_id is None:
            raise AppError(
                409, "railway_line", "Edit Railway invoice lines through the Railway line editor."
            )
        old = {"quantity": str(line.invoiced_quantity), "line_total": str(line.line_total)}
        calculated = await self._line(invoice, line.line_number, payload)
        excluded = {"id", "tax_invoice_id", "invoice", "line_number"}
        for column in calculated.__mapper__.column_attrs:
            if column.key not in excluded:
                setattr(line, column.key, getattr(calculated, column.key))
        self._totals(invoice, invoice.round_off)
        await self.repository.save(invoice)
        self.repository.audit(
            actor_id,
            "update",
            "tax_invoice_line",
            line.id,
            old,
            {"quantity": str(line.invoiced_quantity), "line_total": str(line.line_total)},
        )
        return await self.repository.get_invoice(invoice.id)

    async def transition(self, invoice_id, action, reason, actor_id, is_super_admin):
        invoice = await self._invoice(invoice_id)
        await self.repository.session.refresh(invoice, with_for_update=True)
        transitions = {
            ("DRAFT", "SUBMIT"): "SUBMITTED",
            ("SUBMITTED", "APPROVE"): "APPROVED",
            ("APPROVED", "ISSUE"): "ISSUED",
            ("DRAFT", "CANCEL"): "CANCELLED",
            ("SUBMITTED", "CANCEL"): "CANCELLED",
            ("APPROVED", "CANCEL"): "CANCELLED",
            ("ISSUED", "CANCEL"): "CANCELLED",
        }
        new = transitions.get((invoice.status, action))
        if not new:
            raise AppError(409, "invalid_invoice_transition", "Invoice action is not allowed.")
        if action in {"APPROVE", "ISSUE", "CANCEL"} and not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        if action == "CANCEL" and await self.repository.live_payment_count(invoice.id):
            raise AppError(
                409,
                "invoice_has_payments",
                "This invoice has payments allocated to it. Reverse or remove those "
                "payments before cancelling the invoice.",
            )
        self_approved = False
        if action in {"APPROVE", "ISSUE"} and invoice.loa_id:
            await self._check_loa_limit(invoice, await self._optional(Loa, invoice.loa_id))
        if action == "APPROVE":
            self_approved = invoice.created_by_user_id == actor_id  # permitted for a SUPER-ADMIN
            await self._validate_quantities(invoice)
            invoice.approved_by_user_id, invoice.approved_at = actor_id, datetime.now(UTC)
        if action == "ISSUE":
            await self._validate_quantities(invoice)
            invoice.issued_at = datetime.now(UTC)
        old = invoice.status
        invoice.status = new
        await self.repository.save(invoice)
        self.repository.audit(
            actor_id,
            action.lower(),
            "tax_invoice",
            invoice.id,
            {"status": old},
            {"status": new, **({"self_approved": True} if self_approved else {})},
            reason,
        )
        return await self.repository.get_invoice(invoice.id)

    async def delete_invoice(self, invoice_id, reason, confirm_number, actor_id, is_super_admin):
        """Soft-delete a CANCELLED invoice: it leaves the register and reports but is kept."""
        if not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        invoice = await self._invoice(invoice_id)
        await self.repository.session.refresh(invoice, with_for_update=True)
        if confirm_number.strip() != invoice.invoice_number:
            raise AppError(
                422, "invoice_number_mismatch", "Type the invoice number exactly to confirm."
            )
        if invoice.deleted_at is not None:
            raise AppError(409, "invoice_already_deleted", "This invoice is already deleted.")
        if invoice.status != "CANCELLED":
            raise AppError(
                409,
                "invoice_not_cancelled",
                "Only a cancelled invoice can be deleted. Cancel it first.",
            )
        if await self.repository.live_payment_count(invoice.id):
            raise AppError(
                409,
                "invoice_has_payments",
                "This invoice has payments allocated to it, so it cannot be deleted.",
            )
        invoice.deleted_at = datetime.now(UTC)
        invoice.deleted_by_user_id = actor_id
        invoice.delete_reason = reason
        await self.repository.save(invoice)
        self.repository.audit(
            actor_id,
            "delete",
            "tax_invoice",
            invoice.id,
            {"status": invoice.status, "invoice_number": invoice.invoice_number, "deleted": False},
            {"deleted": True},
            reason,
        )
        return await self.repository.get_invoice(invoice.id)

    async def _line(self, invoice, number, item):
        challan_line = await self._get(
            SupplyChallanLine, item.supply_challan_line_id, "challan_line"
        )
        challan = await self._get(SupplyChallan, challan_line.supply_challan_id, "challan")
        if (
            challan.status not in {"DISPATCHED", "DELIVERED", "ACKNOWLEDGED"}
            or challan.project_id != invoice.project_id
            or challan.loa_id != invoice.loa_id
            or challan.customer_party_id != invoice.customer_party_id
        ):
            raise AppError(
                422,
                "invalid_challan_line",
                "Select a dispatched challan line of this invoice's project, LOA and customer.",
            )
        if invoice.tax_mode == "INTRA_STATE" and item.igst_percent:
            raise AppError(
                422, "tax_mode_conflict", "Line tax percentages do not match the invoice tax mode."
            )
        if invoice.tax_mode == "INTER_STATE" and (item.cgst_percent or item.sgst_percent):
            raise AppError(
                422, "tax_mode_conflict", "Line tax percentages do not match the invoice tax mode."
            )
        if item.cgst_percent != item.sgst_percent:
            raise AppError(422, "unequal_gst_split", "CGST and SGST rates must be equal.")
        if item.igst_percent and (item.cgst_percent or item.sgst_percent):
            raise AppError(422, "mixed_gst_types", "A line cannot carry both IGST and CGST/SGST.")
        rate = await self._contract_rate(challan_line.loa_item_id, challan_line.variation_line_id)
        if rate is None:
            rate = item.sales_rate
        if rate is None:
            raise AppError(422, "sales_rate_required", "A customer-facing sales rate is required.")
        subtotal = money(item.invoiced_quantity * rate)
        discount = money(subtotal * item.discount_percent / 100)
        taxable = money(subtotal - discount)
        cgst, sgst, igst = (
            money(taxable * percent / 100)
            for percent in (item.cgst_percent, item.sgst_percent, item.igst_percent)
        )
        return TaxInvoiceLine(
            line_number=number,
            supply_challan_line_id=challan_line.id,
            loa_item_id=challan_line.loa_item_id,
            variation_line_id=challan_line.variation_line_id,
            product_id=challan_line.product_id,
            description_snapshot=challan_line.description_snapshot,
            hsn_snapshot=challan_line.hsn_snapshot,
            unit_snapshot=challan_line.unit_snapshot,
            oem_snapshot=challan_line.oem_snapshot,
            model_snapshot=challan_line.model_snapshot,
            challan_number_snapshot=challan.challan_number,
            challan_date_snapshot=challan.challan_date,
            invoiced_quantity=item.invoiced_quantity,
            sales_rate=rate,
            discount_percent=item.discount_percent,
            subtotal=subtotal,
            discount_amount=discount,
            taxable_amount=taxable,
            cgst_percent=item.cgst_percent,
            sgst_percent=item.sgst_percent,
            igst_percent=item.igst_percent,
            cgst_amount=cgst,
            sgst_amount=sgst,
            igst_amount=igst,
            line_total=money(taxable + cgst + sgst + igst),
            remarks=item.remarks,
        )

    async def _manual_line(self, invoice, number, item, loa):
        description = (item.description or (loa.description if loa else None) or "").strip()
        if not description:
            raise AppError(
                422, "description_required", "The LOA has no work description; enter one."
            )
        hsn = await self.repository.hsn_by_code(item.hsn_code.strip())
        if hsn is None or not hsn.is_active:
            raise AppError(422, "invalid_hsn", "Choose an active HSN/SAC code from the master.")
        intra = invoice.tax_mode == "INTRA_STATE"
        half = item.gst_percent / 2
        cgst_pct, sgst_pct, igst_pct = (
            (half, half, Decimal("0"))
            if intra
            else (
                Decimal("0"),
                Decimal("0"),
                item.gst_percent,
            )
        )
        subtotal = money(item.quantity * item.rate)
        cgst, sgst, igst = (
            money(subtotal * percent / 100) for percent in (cgst_pct, sgst_pct, igst_pct)
        )
        return TaxInvoiceLine(
            line_number=number,
            loa_item_id=None,
            description_snapshot=description,
            hsn_snapshot=hsn.code,
            unit_snapshot=item.unit.strip(),
            invoiced_quantity=item.quantity,
            sales_rate=item.rate,
            discount_percent=Decimal("0"),
            subtotal=subtotal,
            discount_amount=Decimal("0.00"),
            taxable_amount=subtotal,
            cgst_percent=cgst_pct,
            sgst_percent=sgst_pct,
            igst_percent=igst_pct,
            cgst_amount=cgst,
            sgst_amount=sgst,
            igst_amount=igst,
            line_total=money(subtotal + cgst + sgst + igst),
        )

    async def update_railway_line(self, invoice_id, line_id, payload, actor_id):
        invoice = await self._invoice(invoice_id)
        if invoice.status != "DRAFT":
            raise AppError(409, "invoice_not_draft", "Only draft invoice lines can be edited.")
        line = next((candidate for candidate in invoice.lines if candidate.id == line_id), None)
        if line is None or line.supply_challan_line_id is not None:
            raise AppError(404, "invoice_line_not_found", "Railway invoice line does not exist.")
        loa = await self._optional(Loa, invoice.loa_id)
        old = {"quantity": str(line.invoiced_quantity), "line_total": str(line.line_total)}
        if not (payload.description or "").strip():
            # an edit that leaves the description out keeps the one already on the line
            payload.description = line.description_snapshot
        calculated = await self._manual_line(invoice, line.line_number, payload, loa)
        excluded = {"id", "tax_invoice_id", "invoice", "line_number"}
        for column in calculated.__mapper__.column_attrs:
            if column.key not in excluded:
                setattr(line, column.key, getattr(calculated, column.key))
        self._totals(invoice, invoice.round_off)
        await self._check_loa_limit(invoice, loa)
        await self.repository.save(invoice)
        self.repository.audit(
            actor_id,
            "update",
            "tax_invoice_line",
            line.id,
            old,
            {"quantity": str(line.invoiced_quantity), "line_total": str(line.line_total)},
        )
        return await self.repository.get_invoice(invoice.id)

    async def _check_loa_limit(self, invoice, loa):
        """An LOA cannot be billed beyond its current approved value (original + variations)."""
        if loa is None:
            return
        from app.repositories.contract_repository import ContractRepository
        from app.services.contract_service import ContractService

        position = await ContractService(
            ContractRepository(self.repository.session)
        ).approved_position(loa.id)
        already = await self.repository.billed_taxable_for_loa(loa.id, invoice.id)
        if Decimal(already) + invoice.taxable_amount > position.current_approved_total:
            raise AppError(
                422,
                "loa_value_exceeded",
                "This invoice would bill more than the LOA's approved value: approved "
                f"{position.current_approved_total}, already invoiced {Decimal(already):.2f}, "
                f"this invoice {invoice.taxable_amount}.",
            )

    def _totals(self, invoice, round_off):
        for field in (
            "subtotal",
            "discount_amount",
            "taxable_amount",
            "cgst_amount",
            "sgst_amount",
            "igst_amount",
        ):
            setattr(
                invoice,
                field,
                money(sum((getattr(line, field) for line in invoice.lines), Decimal("0"))),
            )
        invoice.round_off = Decimal("0")
        invoice.grand_total = money(
            invoice.taxable_amount
            + invoice.cgst_amount
            + invoice.sgst_amount
            + invoice.igst_amount
            + invoice.round_off
        )
        # the total is always taken to the nearest whole rupee
        invoice.round_off = rupee_round_off(invoice.grand_total)
        invoice.grand_total = money(invoice.grand_total + invoice.round_off)
        invoice.amount_in_words = inr_amount_in_words(invoice.grand_total)

    async def _validate_quantities(self, invoice):
        challan_lines = [line for line in invoice.lines if line.supply_challan_line_id]
        await self.repository.lock_challan_lines(
            [line.supply_challan_line_id for line in challan_lines]
        )
        totals = defaultdict(lambda: Decimal("0"))
        for line in challan_lines:
            totals[line.supply_challan_line_id] += line.invoiced_quantity
        for challan_line_id, requested in totals.items():
            challan_line = await self._get(SupplyChallanLine, challan_line_id, "challan_line")
            previous = Decimal(await self.repository.invoiced_quantity(challan_line_id, invoice.id))
            if previous + requested > challan_line.dispatched_quantity:
                raise AppError(
                    422,
                    "invoice_quantity_exceeded",
                    "Invoice quantity exceeds the dispatched quantity not yet invoiced.",
                )

    async def _addresses(self, payload):
        if payload.business_scope == "RAILWAY":
            division = await self._get(RailwayDivision, payload.railway_division_id, "division")
            authority = await self._get(RailwayAuthority, payload.railway_authority_id, "authority")
            bill = await self._get(
                RailwayAuthorityAddress, payload.bill_to_railway_address_id, "bill_to"
            )
            ship = await self._get(
                RailwayAuthorityAddress, payload.ship_to_railway_address_id, "ship_to"
            )
            ship_authority = await self._get(RailwayAuthority, ship.authority_id, "authority")
            if (
                authority.division_id != division.id
                or bill.authority_id != authority.id
                or ship_authority.division_id != division.id
            ):
                raise AppError(
                    422,
                    "invalid_railway_address",
                    "Railway authority/address selection is inconsistent.",
                )
            return division, authority, bill, ship, ship_authority
        bill = await self._get(PartyAddress, payload.bill_to_party_address_id, "bill_to")
        ship = await self._get(PartyAddress, payload.ship_to_party_address_id, "ship_to")
        if bill.party_id != payload.customer_party_id or ship.party_id != payload.customer_party_id:
            raise AppError(
                422,
                "invalid_customer_address",
                "Billing and shipping addresses must belong to the customer.",
            )
        return None, None, bill, ship, None

    async def _optional(self, model, record_id):
        return await self._get(model, record_id, model.__tablename__) if record_id else None

    async def _get(self, model, record_id, name):
        record = await self.repository.get(model, record_id)
        if record is None:
            raise AppError(
                422, f"invalid_{name}", f"Selected {name.replace('_', ' ')} does not exist."
            )
        return record

    async def refresh_customer_gst(self, invoice_id, actor_id):
        """Re-pick the customer GSTIN for the bill-to state. Drafts only; issued stay frozen."""
        record = await self._invoice(invoice_id)
        if record.status != "DRAFT":
            raise AppError(
                409,
                "invoice_not_draft",
                "Only a draft can be refreshed; issued documents stay as issued.",
            )
        state_code = (record.bill_to_snapshot or {}).get("state_code")
        gst = await self.repository.customer_gst(
            record.customer_party_id,
            record.invoice_date,
            state_code,
            record.business_scope == "RAILWAY",
            record.railway_division_id,
        )
        old = record.customer_gst_snapshot
        record.customer_gst_snapshot = gst_snapshot(gst) if gst else None
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "refresh_customer_gstin",
            "tax_invoice",
            record.id,
            old={"gstin": (old or {}).get("gstin")},
            new={"gstin": (record.customer_gst_snapshot or {}).get("gstin")},
        )
        return await self._invoice(invoice_id)

    async def _invoice(self, invoice_id):
        record = await self.repository.get_invoice(invoice_id)
        if record is None:
            raise AppError(404, "invoice_not_found", "Tax Invoice does not exist.")
        return record
