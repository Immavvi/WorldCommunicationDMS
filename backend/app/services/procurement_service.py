from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from app.core.errors import AppError
from app.models.contracts import LoaItem
from app.models.master_data import (
    Loa,
    OemProfile,
    Party,
    ProductModel,
    Project,
    RailwayDivision,
    RailwayZone,
)
from app.models.procurement import (
    ProcurementRequirement,
    ProcurementRequirementLine,
    PurchaseOrder,
    PurchaseOrderLine,
)
from app.repositories.gst_lookup import find_customer_gst
from app.repositories.procurement_repository import MASTER_MODELS, ProcurementRepository
from app.schemas.procurement import (
    CommitmentResponse,
    PoLineCreate,
    PurchaseOrderCreate,
    RequirementCreate,
    RequirementUpdate,
)
from app.services.contract_service import ContractService
from app.services.organization_snapshot import with_address
from app.services.rounding import rupee_round_off
from app.services.snapshot_service import contract_snapshot_values, gst_snapshot_values

MONEY = Decimal("0.01")
COMMITTED_PO_STATUSES = frozenset({"APPROVED", "ISSUED", "PARTIALLY_FULFILLED", "FULFILLED"})


def money(value: Decimal) -> Decimal:
    return value.quantize(MONEY, rounding=ROUND_HALF_UP)


def snapshot(record, fields: tuple[str, ...]) -> dict:
    return {field: getattr(record, field) for field in fields}


class ProcurementService:
    def __init__(
        self, repository: ProcurementRepository, contract_service: ContractService
    ) -> None:
        self.repository = repository
        self.contract_service = contract_service

    async def create_requirement(self, payload: RequirementCreate, actor_id: UUID):
        project = await self._get(Project, payload.project_id, "project")
        await self._validate_loa(payload.loa_id, project.id)
        lines = []
        for number, item in enumerate(payload.lines, 1):
            await self._validate_contract_source(
                payload.loa_id, item.loa_item_id, item.variation_line_id
            )
            await self._get(MASTER_MODELS["unit"], item.unit_id, "unit")
            lines.append(ProcurementRequirementLine(line_number=number, **item.model_dump()))
        requirement = ProcurementRequirement(
            requirement_number=await self.repository.next_number("PROCUREMENT_REQUIREMENT"),
            requested_by_user_id=actor_id,
            lines=lines,
            **payload.model_dump(exclude={"lines"}),
        )
        await self.repository.save(requirement)
        self.repository.audit(
            actor_id,
            "create",
            "procurement_requirement",
            requirement.id,
            new={"requirement_number": requirement.requirement_number},
        )
        return await self.repository.get_requirement(requirement.id)

    async def create_po(self, payload: PurchaseOrderCreate, actor_id: UUID):
        project = await self._get(Project, payload.project_id, "project")
        loa = await self._validate_loa(payload.loa_id, project.id)
        vendor = await self._get(MASTER_MODELS["party"], payload.vendor_party_id, "vendor")
        if not vendor.is_active or not any(role.role in {"VENDOR", "OEM"} for role in vendor.roles):
            raise AppError(
                422, "invalid_vendor", "The selected party is not an active vendor or OEM supplier."
            )
        organization = await self._get(
            MASTER_MODELS["organization"], payload.organization_id, "organization"
        )
        billing = await self._get(
            MASTER_MODELS["organization_address"],
            payload.billing_organization_address_id,
            "billing_address",
        )
        if billing.organization_id != organization.id or billing.address_type not in {
            "BILL_TO",
            "REGISTERED",
            "OFFICE",
        }:
            raise AppError(
                422,
                "invalid_billing_address",
                "Billing address does not belong to the buyer organization.",
            )
        shipping = await self._shipping_address(payload, organization.id)
        payment_term = await self._optional("payment_term", payload.payment_term_id)
        terms = await self._optional("terms_version", payload.terms_version_id)
        zone = (
            await self._get(RailwayZone, project.railway_zone_id, "railway_zone")
            if project.railway_zone_id
            else None
        )
        division_id = (
            loa.railway_division_id
            if loa and loa.railway_division_id
            else project.railway_division_id
        )
        division = (
            await self._get(RailwayDivision, division_id, "railway_division")
            if division_id
            else None
        )
        requirement_record = (
            await self.repository.get_requirement(payload.procurement_requirement_id)
            if payload.procurement_requirement_id
            else None
        )
        if payload.delivery_date and payload.delivery_date < payload.po_date:
            raise AppError(
                422, "invalid_delivery_date", "The delivery date cannot be before the PO date."
            )
        if requirement_record is not None:
            await self._validate_requirement(requirement_record, project.id, payload)
        vendor_gst = await self.repository.party_gst(vendor.id, payload.po_date)
        organization_gst = await self.repository.organization_gst(organization.id, payload.po_date)
        self._validate_tax_mode(payload.tax_mode, vendor_gst, organization_gst)
        for record, code in ((billing, "billing_address"), (shipping, "shipping_address")):
            if not record.is_active:
                raise AppError(422, f"inactive_{code}", "The selected address is inactive.")
        vendor_address = next(
            (
                address
                for address in vendor.addresses
                if address.is_active and address.address_type == "REGISTERED"
            ),
            next((address for address in vendor.addresses if address.is_active), None),
        )
        if terms and terms.terms_set.context not in {"PURCHASE", "GENERAL"}:
            raise AppError(422, "invalid_terms_context", "Select PURCHASE or GENERAL terms.")
        railway_gst = (
            await find_customer_gst(
                self.repository.session,
                party_id=None,
                on_date=payload.po_date,
                state_code=shipping.state_code,
                railway=True,
                division_id=division.id,
            )
            if division
            else None
        )
        po = PurchaseOrder(
            po_number=await self.repository.next_number("PURCHASE_ORDER"),
            created_by_user_id=actor_id,
            vendor_snapshot=snapshot(
                vendor, ("code", "legal_name", "trade_name", "pan", "email", "phone")
            ),
            organization_snapshot=await with_address(
                self.repository.session,
                snapshot(
                    organization, ("code", "legal_name", "trade_name", "pan", "email", "phone")
                ),
                organization.id,
            ),
            organization_gst_snapshot=gst_snapshot_values(organization_gst),
            billing_address_snapshot=self._address_snapshot(billing),
            shipping_address_snapshot=self._address_snapshot(shipping),
            payment_terms_snapshot=snapshot(
                payment_term, ("code", "name", "description", "due_days")
            )
            if payment_term
            else None,
            terms_snapshot={"id": str(terms.id), "version": terms.version, "content": terms.content}
            if terms
            else None,
            railway_gst_snapshot=gst_snapshot_values(railway_gst) if railway_gst else None,
            vendor_gstin_snapshot=vendor_gst.gstin if vendor_gst else None,
            vendor_address_snapshot=self._address_snapshot(vendor_address)
            if vendor_address
            else None,
            procurement_requirement_number_snapshot=(
                requirement_record.requirement_number if requirement_record else None
            ),
            **contract_snapshot_values(project, loa, zone, division),
            **payload.model_dump(exclude={"lines"}),
        )
        po.lines = [
            await self._build_po_line(po, number, item)
            for number, item in enumerate(payload.lines, 1)
        ]
        self._set_totals(po, payload.round_off)
        await self.repository.save(po)
        self.repository.audit(
            actor_id, "assign_number", "purchase_order", po.id, new={"po_number": po.po_number}
        )
        self.repository.audit(
            actor_id, "create", "purchase_order", po.id, new={"grand_total": str(po.grand_total)}
        )
        return await self.repository.get_po(po.id)

    async def transition_requirement(
        self,
        requirement_id: UUID,
        action: str,
        reason: str,
        actor_id: UUID,
        is_super_admin: bool = False,
    ):
        record = await self.repository.get_requirement(requirement_id)
        if record is None:
            raise AppError(404, "requirement_not_found", "Procurement requirement does not exist.")
        await self.repository.session.refresh(record, with_for_update=True)
        transitions = {
            ("DRAFT", "SUBMIT"): "SUBMITTED",
            ("SUBMITTED", "APPROVE"): "APPROVED",
            ("SUBMITTED", "REJECT"): "REJECTED",
            ("DRAFT", "CANCEL"): "CANCELLED",
            ("SUBMITTED", "CANCEL"): "CANCELLED",
            ("APPROVED", "CANCEL"): "CANCELLED",
        }
        new_status = transitions.get((record.status, action))
        if not new_status:
            raise AppError(
                409, "invalid_requirement_transition", "Requirement action is not allowed."
            )
        if (
            action == "CANCEL"
            and record.status == "APPROVED"
            and await self.repository.requirement_has_live_po(record.id)
        ):
            raise AppError(
                409,
                "requirement_in_use",
                "A purchase order is raised against this requirement; cancel that PO first.",
            )
        self_approved = action == "APPROVE" and record.requested_by_user_id == actor_id
        if self_approved and not is_super_admin:
            raise AppError(
                403, "self_approval_denied", "The requirement creator cannot approve it."
            )
        old = record.status
        record.status = new_status
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            action.lower(),
            "procurement_requirement",
            record.id,
            {"status": old},
            {"status": new_status, **({"self_approved": True} if self_approved else {})},
            reason,
        )
        return await self.repository.get_requirement(record.id)

    async def update_requirement(
        self, requirement_id: UUID, payload: RequirementUpdate, actor_id: UUID
    ):
        record = await self.repository.get_requirement(requirement_id)
        if record is None:
            raise AppError(404, "requirement_not_found", "Procurement requirement does not exist.")
        if record.status != "DRAFT":
            raise AppError(409, "requirement_immutable", "Only draft requirements can be edited.")
        values = payload.model_dump(exclude_unset=True)
        old = {key: str(getattr(record, key)) if getattr(record, key) else None for key in values}
        for key, value in values.items():
            setattr(record, key, value)
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "update",
            "procurement_requirement",
            record.id,
            old,
            {key: str(value) if value else None for key, value in values.items()},
        )
        return await self.repository.get_requirement(record.id)

    async def update_po_line(
        self, po_id: UUID, line_id: UUID, payload: PoLineCreate, actor_id: UUID
    ):
        po = await self.repository.get_po(po_id)
        if po is None:
            raise AppError(404, "purchase_order_not_found", "Purchase order does not exist.")
        if po.status != "DRAFT":
            raise AppError(409, "purchase_order_immutable", "Only draft PO lines can be edited.")
        line = next((candidate for candidate in po.lines if candidate.id == line_id), None)
        if line is None:
            raise AppError(404, "purchase_order_line_not_found", "PO line does not exist.")
        old = {
            "ordered_quantity": str(line.ordered_quantity),
            "unit_rate": str(line.unit_rate),
            "line_total": str(line.line_total),
        }
        calculated = await self._build_po_line(po, line.line_number, payload)
        excluded = {"id", "purchase_order_id", "purchase_order", "line_number"}
        for column in calculated.__mapper__.column_attrs:
            if column.key not in excluded:
                setattr(line, column.key, getattr(calculated, column.key))
        self._set_totals(po, po.round_off)
        await self.repository.save(po)
        self.repository.audit(
            actor_id,
            "update_line",
            "purchase_order_line",
            line.id,
            old,
            {
                "ordered_quantity": str(line.ordered_quantity),
                "unit_rate": str(line.unit_rate),
                "line_total": str(line.line_total),
            },
        )
        return await self.repository.get_po(po.id)

    async def transition_po(
        self, po_id: UUID, action: str, reason: str, actor_id: UUID, is_super_admin: bool
    ):
        po = await self.repository.get_po(po_id)
        if po is None:
            raise AppError(404, "purchase_order_not_found", "Purchase order does not exist.")
        await self.repository.session.refresh(po, with_for_update=True)
        transitions = {
            ("DRAFT", "SUBMIT"): "SUBMITTED",
            ("SUBMITTED", "APPROVE"): "APPROVED",
            ("APPROVED", "ISSUE"): "ISSUED",
            ("SUBMITTED", "REJECT"): "REJECTED",
            ("DRAFT", "CANCEL"): "CANCELLED",
            ("SUBMITTED", "CANCEL"): "CANCELLED",
            ("APPROVED", "CANCEL"): "CANCELLED",
            ("ISSUED", "CANCEL"): "CANCELLED",
            # a PO closed by mistake (e.g. management never approved it); SUPER-ADMIN only
            ("CLOSED", "CANCEL"): "CANCELLED",
            # goods received before issue: issuing only records the date, status is kept
            ("PARTIALLY_FULFILLED", "ISSUE"): "PARTIALLY_FULFILLED",
            ("FULFILLED", "ISSUE"): "FULFILLED",
            ("ISSUED", "CLOSE"): "CLOSED",
            ("PARTIALLY_FULFILLED", "CLOSE"): "CLOSED",
            ("FULFILLED", "CLOSE"): "CLOSED",
            # undo a close: status is restored from what has actually been received
            ("CLOSED", "REOPEN"): "ISSUED",
        }
        new_status = transitions.get((po.status, action))
        if not new_status or (action == "ISSUE" and po.issued_at and po.status != "APPROVED"):
            raise AppError(409, "invalid_po_transition", "Purchase order action is not allowed.")
        if action in {"APPROVE", "ISSUE", "CLOSE", "REOPEN"} and not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        if action == "REJECT" and not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        needs_super = {"APPROVED", "ISSUED", "CLOSED"}
        if action == "CANCEL" and po.status in needs_super and not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        if action == "CANCEL" and await self.repository.po_has_live_receipts(po.id):
            raise AppError(
                409,
                "po_has_receipts",
                "Goods have already been received against this purchase order. "
                "Cancel those receipts first.",
            )
        if action == "CANCEL":
            from app.services.vendor_payment_service import VendorPaymentService

            if await VendorPaymentService(self.repository.session).has_payments(po.id):
                raise AppError(
                    409,
                    "po_has_payments",
                    "Money has been paid against this purchase order. Void those payments first.",
                )
        # Owner decision: a SUPER-ADMIN may approve a PO they created, without a reason. The
        # approval is still audited, and it is flagged as a self-approval below.
        self_approved = action == "APPROVE" and po.created_by_user_id == actor_id
        if action == "APPROVE":
            await self._validate_po_commitments(po)
            po.approved_by_user_id = actor_id
            po.approved_at = datetime.now(UTC)
        if action == "ISSUE":
            po.issued_at = datetime.now(UTC)
        if action == "REOPEN":
            if not reason.strip():
                raise AppError(422, "reason_required", "A reason is required to reopen a PO.")
            from app.repositories.receiving_repository import ReceivingRepository

            receiving = ReceivingRepository(self.repository.session)
            accepted = [Decimal(await receiving.accepted_quantity(ln.id)) for ln in po.lines]
            if not any(accepted):
                new_status = "ISSUED"
            elif all(a >= ln.ordered_quantity for a, ln in zip(accepted, po.lines, strict=True)):
                new_status = "FULFILLED"
            else:
                new_status = "PARTIALLY_FULFILLED"
        old = po.status
        po.status = new_status
        await self.repository.save(po)
        self.repository.audit(
            actor_id,
            action.lower(),
            "purchase_order",
            po.id,
            {"status": old},
            {"status": new_status, **({"self_approved": True} if self_approved else {})},
            reason,
        )
        return await self.repository.get_po(po.id)

    async def delete_po(
        self, po_id: UUID, reason: str, confirm_po_number: str, actor_id: UUID, is_super_admin: bool
    ):
        """Permanently remove a purchase order raised by mistake.

        Only orders that were never issued and have no receipts can be deleted; the
        full record is written to the audit log first. The PO number is not reused.
        """
        po = await self.repository.get_po(po_id)
        if po is None:
            raise AppError(404, "purchase_order_not_found", "Purchase order does not exist.")
        if confirm_po_number.strip() != po.po_number:
            raise AppError(
                422, "po_number_mismatch", "Type the purchase order number exactly to confirm."
            )
        if po.status in {"ISSUED", "PARTIALLY_FULFILLED", "FULFILLED", "CLOSED"}:
            raise AppError(
                409,
                "purchase_order_not_deletable",
                "An issued purchase order is a business record and cannot be deleted. "
                "Cancel it instead.",
            )
        if po.status == "APPROVED" and not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        if await self.repository.po_has_downstream_records(po.id):
            raise AppError(
                409,
                "purchase_order_in_use",
                "Receipts already refer to this purchase order, so it cannot be deleted.",
            )
        snapshot = {
            "po_number": po.po_number,
            "status": po.status,
            "po_date": str(po.po_date),
            "vendor_party_id": str(po.vendor_party_id),
            "grand_total": str(po.grand_total),
            "lines": [
                {
                    "line_number": line.line_number,
                    "description": line.description,
                    "quantity": str(line.ordered_quantity),
                    "rate": str(line.unit_rate),
                }
                for line in po.lines
            ],
        }
        self.repository.audit(actor_id, "delete", "purchase_order", po.id, snapshot, None, reason)
        await self.repository.delete(po)

    async def commitments(self, loa_id: UUID):
        position = await self.contract_service.approved_position(loa_id)
        result = []
        for item in position.lines:
            committed = Decimal(
                await self.repository.committed_quantity(
                    loa_item_id=item.loa_item_id,
                    variation_line_id=item.contractual_item_id
                    if item.origin == "VARIATION"
                    else None,
                )
            )
            result.append(
                CommitmentResponse(
                    contractual_item_id=item.contractual_item_id,
                    origin=item.origin,
                    item_number=item.item_number,
                    description=item.description,
                    unit_id=item.unit_id,
                    hsn_code_id=item.hsn_code_id,
                    approved_quantity=item.current_approved_quantity,
                    committed_quantity=committed,
                    remaining_quantity=item.current_approved_quantity - committed,
                )
            )
        return result

    async def _validate_requirement(self, requirement, project_id, payload) -> None:
        if requirement.status != "APPROVED":
            raise AppError(
                422, "requirement_not_approved", "The procurement requirement is not approved."
            )
        if requirement.project_id != project_id or (
            requirement.loa_id and requirement.loa_id != payload.loa_id
        ):
            raise AppError(
                422,
                "requirement_mismatch",
                "The procurement requirement belongs to a different project or LOA.",
            )
        for line in payload.lines:
            wanted = next(
                (
                    r
                    for r in requirement.lines
                    if (line.loa_item_id and r.loa_item_id == line.loa_item_id)
                    or (line.variation_line_id and r.variation_line_id == line.variation_line_id)
                ),
                None,
            )
            if wanted is None:
                continue
            already = await self.repository.requirement_ordered_quantity(
                requirement.id,
                loa_item_id=line.loa_item_id,
                variation_line_id=line.variation_line_id,
            )
            if Decimal(already) + line.ordered_quantity > wanted.required_quantity:
                raise AppError(
                    422,
                    "requirement_quantity_exceeded",
                    "The PO quantity exceeds the quantity required by the requirement.",
                )

    @staticmethod
    def _validate_tax_mode(tax_mode, vendor_gst, organization_gst) -> None:
        if vendor_gst is None or organization_gst is None:
            return
        vendor_state = (vendor_gst.gstin or "")[:2]
        buyer_state = organization_gst.state_code
        if not vendor_state or not buyer_state:
            return
        expected = "INTRA_STATE" if vendor_state == buyer_state else "INTER_STATE"
        if tax_mode != expected:
            raise AppError(
                422,
                "tax_mode_state_mismatch",
                f"Vendor and buyer states require {expected.replace('_', '-').lower()} GST.",
            )

    async def _build_po_line(self, po, number, item):
        await self._validate_contract_source(po.loa_id, item.loa_item_id, item.variation_line_id)
        unit = await self._get(MASTER_MODELS["unit"], item.unit_id, "unit")
        if not unit.is_active:
            raise AppError(422, "inactive_unit", "The selected unit is inactive.")
        if item.ordered_quantity != item.ordered_quantity.quantize(
            Decimal(1).scaleb(-(unit.decimal_places or 0))
        ):
            raise AppError(
                422,
                "quantity_decimals",
                f"{unit.code} allows {unit.decimal_places or 0} decimal places.",
            )
        source = (
            await self.repository.get_item(item.loa_item_id)
            if item.loa_item_id
            else await self.repository.get_variation_line(item.variation_line_id)
        )
        if source is not None and source.unit_id and source.unit_id != item.unit_id:
            raise AppError(
                422,
                "unit_mismatch",
                "The PO line unit must match the unit of the LOA item.",
            )
        hsn = await self._optional("hsn", item.hsn_code_id)
        product_model = (
            await self._get(ProductModel, item.product_model_id, "product_model")
            if item.product_model_id
            else None
        )
        oem = None
        if product_model:
            profile = await self._get(OemProfile, product_model.oem_profile_id, "oem_profile")
            oem = await self._get(Party, profile.party_id, "oem")
        if po.tax_mode == "INTRA_STATE" and item.igst_percent != 0:
            raise AppError(
                422, "invalid_tax_components", "Intra-state PO lines cannot contain IGST."
            )
        if po.tax_mode == "INTER_STATE" and (item.cgst_percent != 0 or item.sgst_percent != 0):
            raise AppError(
                422, "invalid_tax_components", "Inter-state PO lines cannot contain CGST or SGST."
            )
        subtotal = money(item.ordered_quantity * item.unit_rate)
        discount = money(subtotal * item.discount_percent / Decimal("100"))
        taxable = money(subtotal - discount)
        cgst = money(taxable * item.cgst_percent / Decimal("100"))
        sgst = money(taxable * item.sgst_percent / Decimal("100"))
        igst = money(taxable * item.igst_percent / Decimal("100"))
        return PurchaseOrderLine(
            line_number=number,
            hsn_code=hsn.code if hsn else None,
            unit_snapshot=f"{unit.code} - {unit.symbol}",
            model_snapshot=(
                f"{product_model.model_number} - {product_model.name}"
                if product_model and product_model.name
                else product_model.model_number
                if product_model
                else (item.model_number or None)
            ),
            oem_snapshot=(oem.trade_name or oem.legal_name) if oem else None,
            subtotal=subtotal,
            discount_amount=discount,
            taxable_amount=taxable,
            cgst_amount=cgst,
            sgst_amount=sgst,
            igst_amount=igst,
            line_total=money(taxable + cgst + sgst + igst),
            **item.model_dump(exclude={"hsn_code_id", "model_number"}),
        )

    def _set_totals(self, po, round_off):
        po.subtotal = money(sum((line.subtotal for line in po.lines), Decimal("0")))
        po.discount_amount = money(sum((line.discount_amount for line in po.lines), Decimal("0")))
        po.taxable_amount = money(sum((line.taxable_amount for line in po.lines), Decimal("0")))
        po.cgst_amount = money(sum((line.cgst_amount for line in po.lines), Decimal("0")))
        po.sgst_amount = money(sum((line.sgst_amount for line in po.lines), Decimal("0")))
        po.igst_amount = money(sum((line.igst_amount for line in po.lines), Decimal("0")))
        # Courier / other charges are taxed at the PO's courier GST rate, split by tax mode.
        courier = money(po.courier_charges or Decimal("0"))
        rate = po.courier_gst_percent if po.courier_gst_percent is not None else Decimal("18")
        courier_tax = money(courier * rate / Decimal("100"))
        po.courier_charges = courier
        po.courier_gst_percent = rate
        po.taxable_amount = money(po.taxable_amount + courier)
        if po.tax_mode == "INTRA_STATE":
            # CGST and SGST are always equal: round one half, and the total follows it
            half = money(courier * rate / Decimal("200"))
            courier_tax = half * 2
            po.cgst_amount = money(po.cgst_amount + half)
            po.sgst_amount = money(po.sgst_amount + half)
        else:
            po.igst_amount = money(po.igst_amount + courier_tax)
        po.round_off = Decimal("0")
        po.grand_total = money(
            sum((line.line_total for line in po.lines), Decimal("0"))
            + courier
            + courier_tax
            + po.round_off
        )
        # the total is always taken to the nearest whole rupee
        po.round_off = rupee_round_off(po.grand_total)
        po.grand_total = money(po.grand_total + po.round_off)

    async def _validate_po_commitments(self, po):
        # lock the contract items in one fixed order, so two POs sharing items cannot deadlock
        sources = {(line.loa_item_id, line.variation_line_id) for line in po.lines}
        for loa_item_id, variation_line_id in sorted(
            (pair for pair in sources if any(pair)), key=lambda pair: str(pair)
        ):
            await self.repository.lock_contract_source(
                loa_item_id=loa_item_id, variation_line_id=variation_line_id
            )
        for line in po.lines:
            if not line.loa_item_id and not line.variation_line_id:
                continue
            await self.repository.lock_contract_source(
                loa_item_id=line.loa_item_id, variation_line_id=line.variation_line_id
            )
            approved = await self._approved_quantity(
                po.loa_id, line.loa_item_id, line.variation_line_id
            )
            committed = Decimal(
                await self.repository.committed_quantity(
                    loa_item_id=line.loa_item_id,
                    variation_line_id=line.variation_line_id,
                    exclude_po_id=po.id,
                )
            )
            same_po = sum(
                (
                    candidate.ordered_quantity
                    for candidate in po.lines
                    if candidate.loa_item_id == line.loa_item_id
                    and candidate.variation_line_id == line.variation_line_id
                ),
                Decimal("0"),
            )
            if committed + same_po > approved:
                raise AppError(
                    422,
                    "contract_quantity_exceeded",
                    "PO quantity exceeds the remaining approved contractual quantity.",
                )

    async def _approved_quantity(self, loa_id, loa_item_id, variation_line_id):
        if loa_id is None:
            raise AppError(422, "loa_required", "Contract-linked lines require an LOA.")
        position = await self.contract_service.approved_position(loa_id)
        target = variation_line_id or loa_item_id
        line = next(
            (entry for entry in position.lines if entry.contractual_item_id == target), None
        )
        if line is None:
            raise AppError(
                422,
                "invalid_contract_source",
                "Contractual item is not in the current approved position.",
            )
        return line.current_approved_quantity

    async def _validate_contract_source(self, loa_id, loa_item_id, variation_line_id):
        if loa_item_id:
            item = await self._get(LoaItem, loa_item_id, "loa_item")
            if loa_id is None or item.loa_id != loa_id:
                raise AppError(
                    422, "invalid_contract_source", "LOA item does not belong to the selected LOA."
                )
        if variation_line_id:
            line = await self.repository.get_variation_line(variation_line_id)
            if (
                line is None
                or line.loa_item_id is not None
                or line.direction != "POSITIVE"
                or loa_id is None
                or line.variation.loa_id != loa_id
            ):
                raise AppError(
                    422,
                    "invalid_contract_source",
                    "Variation item is not an approved standalone item for the selected LOA.",
                )

    async def _validate_loa(self, loa_id, project_id):
        if loa_id:
            loa = await self._get(Loa, loa_id, "loa")
            if loa.project_id != project_id:
                raise AppError(422, "invalid_loa", "LOA does not belong to the selected project.")
            return loa
        return None

    async def _shipping_address(self, payload, organization_id):
        if payload.ship_to_organization_address_id:
            address = await self._get(
                MASTER_MODELS["organization_address"],
                payload.ship_to_organization_address_id,
                "shipping_address",
            )
            if address.organization_id != organization_id or address.address_type not in {
                "SHIP_TO",
                "OFFICE",
                "REGISTERED",
            }:
                raise AppError(
                    422,
                    "invalid_shipping_address",
                    "Select a saved ship-to, office or registered buyer address.",
                )
            return address
        address = await self._get(
            MASTER_MODELS["party_address"], payload.ship_to_party_address_id, "shipping_address"
        )
        if address.address_type not in {"SHIP_TO", "CONSIGNEE"}:
            raise AppError(
                422, "invalid_shipping_address", "Select a saved party shipping address."
            )
        return address

    async def _optional(self, kind, record_id):
        return await self._get(MASTER_MODELS[kind], record_id, kind) if record_id else None

    async def _get(self, model, record_id, name):
        record = await self.repository.get(model, record_id)
        if record is None:
            raise AppError(
                422, f"invalid_{name}", f"Selected {name.replace('_', ' ')} does not exist."
            )
        return record

    @staticmethod
    def _address_snapshot(address):
        return snapshot(
            address,
            (
                "label",
                "address_line_1",
                "address_line_2",
                "city",
                "district",
                "state",
                "state_code",
                "postal_code",
                "country",
                "contact_name",
                "phone",
                "email",
            ),
        )
