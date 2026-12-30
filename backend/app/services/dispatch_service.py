from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID

from app.core.errors import AppError
from app.models.dispatch import SupplyChallan, SupplyChallanLine
from app.models.master_data import (
    HsnCode,
    Loa,
    OemProfile,
    OrganizationAddress,
    Party,
    PartyAddress,
    ProductCategory,
    ProductModel,
    Project,
    RailwayAuthority,
    RailwayAuthorityAddress,
    RailwayDivision,
    RailwayZone,
    UnitOfMeasure,
)
from app.repositories.dispatch_repository import (
    DISPATCHED_STATUSES,
    PENDING_STATUSES,
    DispatchRepository,
)
from app.repositories.gst_lookup import find_customer_gst
from app.repositories.procurement_repository import ProcurementRepository
from app.schemas.dispatch import (
    AcknowledgementCreate,
    ChallanCreate,
    SupplyPositionLine,
)
from app.services.contract_service import ContractService
from app.services.organization_snapshot import with_address
from app.services.snapshot_service import contract_snapshot_values, gst_snapshot_values

COUNTED_CHALLAN_STATUSES = frozenset({"DISPATCHED", "DELIVERED", "ACKNOWLEDGED"})


def snapshot(record, fields):
    return {field: getattr(record, field) for field in fields}


ADDRESS_FIELDS = (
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
)


class DispatchService:
    def __init__(
        self,
        repository: DispatchRepository,
        procurement_repository: ProcurementRepository,
        contract_service: ContractService,
    ):
        self.repository = repository
        self.procurement_repository = procurement_repository
        self.contract_service = contract_service

    async def create(self, payload: ChallanCreate, actor_id: UUID):
        project = await self._get(Project, payload.project_id, "project")
        if payload.customer_party_id is None:
            payload.customer_party_id = await self._default_customer(project, payload)
        if project.business_scope != payload.business_scope or project.customer_party_id not in (
            None,
            payload.customer_party_id,
        ):
            raise AppError(
                422, "invalid_project_context", "Challan scope/customer must match the project."
            )
        customer = await self._get(Party, payload.customer_party_id, "customer")
        if not customer.is_active or not any(role.role == "CUSTOMER" for role in customer.roles):
            raise AppError(422, "invalid_customer", "Selected party is not an active customer.")
        loa = None
        if payload.loa_id:
            loa = await self._get(Loa, payload.loa_id, "loa")
            if loa.project_id != project.id:
                raise AppError(422, "invalid_loa", "LOA does not belong to the project.")
        if payload.business_scope == "RAILWAY" and payload.railway_division_id is None:
            # The division follows the LOA (else the project) - never typed in.
            payload.railway_division_id = (
                loa.railway_division_id if loa else None
            ) or project.railway_division_id
            if payload.railway_division_id is None:
                raise AppError(
                    422,
                    "division_unknown",
                    "The LOA / project has no Railway division; set it first.",
                )
        bill_to = await self._bill_to(payload, loa)
        division, consignee, delivery = await self._destination(payload)
        manual = payload.manual_consignee
        if manual is not None:
            delivery = self._manual_delivery(manual)
        zone = (
            await self._get(RailwayZone, project.railway_zone_id, "railway_zone")
            if project.railway_zone_id
            else None
        )
        division_id = loa.railway_division_id if loa else project.railway_division_id
        contract_division = division or (
            await self._get(RailwayDivision, division_id, "railway_division")
            if division_id
            else None
        )
        contract_division_id = division_id or project.railway_division_id
        if division is not None and contract_division_id and division.id != contract_division_id:
            raise AppError(
                422,
                "division_mismatch",
                "The Railway division must be the division of the LOA / project.",
            )
        dispatch_from = await self._get(
            OrganizationAddress, payload.dispatch_from_address_id, "dispatch_from"
        )
        inactive = [
            name
            for name, record in (
                ("division", division),
                ("consignee", consignee),
                ("delivery address", delivery),
                ("dispatch-from address", dispatch_from),
            )
            if record is not None and getattr(record, "is_active", True) is False
        ]
        if inactive:
            raise AppError(
                422,
                "inactive_record",
                f"Inactive records cannot be used: {', '.join(inactive)}.",
            )
        lines = [
            await self._build_line(payload, number, line)
            for number, line in enumerate(payload.lines, 1)
        ]
        challan = SupplyChallan(
            challan_number=await self._next_number(division),
            created_by_user_id=actor_id,
            customer_snapshot=snapshot(
                customer, ("code", "legal_name", "trade_name", "email", "phone")
            ),
            customer_gst_snapshot=gst_snapshot_values(
                await find_customer_gst(
                    self.repository.session,
                    party_id=customer.id,
                    on_date=payload.challan_date,
                    state_code=delivery.state_code,
                    railway=payload.business_scope == "RAILWAY",
                    division_id=contract_division.id if contract_division else None,
                )
            ),
            division_snapshot=snapshot(division, ("code", "name")) if division else None,
            consignee_snapshot=self._consignee_snapshot(consignee, manual),
            bill_to_snapshot=snapshot(bill_to, ("code", "name", "designation", "email", "phone"))
            if bill_to
            else None,
            delivery_address_snapshot=snapshot(delivery, ADDRESS_FIELDS),
            dispatch_from_snapshot=snapshot(dispatch_from, ADDRESS_FIELDS),
            organization_snapshot=await self._organization_snapshot(
                dispatch_from, payload.challan_date
            ),
            **contract_snapshot_values(project, loa, zone, contract_division),
            lines=lines,
            **payload.model_dump(exclude={"lines", "manual_consignee", "bill_to_authority_id"}),
            bill_to_authority_id=bill_to.id if bill_to else None,
        )
        await self.repository.save(challan)
        await self._validate_dispatch(challan)
        self.repository.audit(
            actor_id,
            "assign_number",
            "supply_challan",
            challan.id,
            new={"challan_number": challan.challan_number},
        )
        self.repository.audit(
            actor_id,
            "create",
            "supply_challan",
            challan.id,
            new={"business_scope": challan.business_scope},
        )
        for line in challan.lines:
            self.repository.audit(
                actor_id,
                "create",
                "supply_challan_line",
                line.id,
                new={"quantity": str(line.dispatched_quantity)},
            )
        return await self.repository.get_challan(challan.id)

    async def transition(self, challan_id, action, reason, actor_id, is_super_admin):
        challan = await self._challan(challan_id)
        await self.repository.session.refresh(challan, with_for_update=True)
        transitions = {
            ("DRAFT", "READY"): "READY",
            ("READY", "DISPATCH"): "DISPATCHED",
            ("DISPATCHED", "DELIVER"): "DELIVERED",
            ("DRAFT", "CANCEL"): "CANCELLED",
            ("READY", "CANCEL"): "CANCELLED",
            ("DISPATCHED", "CANCEL"): "CANCELLED",
            ("DELIVERED", "CANCEL"): "CANCELLED",
            ("ACKNOWLEDGED", "CANCEL"): "CANCELLED",
        }
        new_status = transitions.get((challan.status, action))
        if not new_status:
            raise AppError(409, "invalid_challan_transition", "Challan action is not allowed.")
        if action == "CANCEL" and challan.status in COUNTED_CHALLAN_STATUSES and not is_super_admin:
            raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")
        if action == "CANCEL":
            documents = await self.repository.live_billing_documents_for_challan(challan.id)
            if documents:
                raise AppError(
                    409,
                    "challan_has_billing",
                    f"This challan is already billed on {', '.join(documents)}. "
                    "Cancel those documents first.",
                )
        if action == "DISPATCH":
            await self._validate_dispatch(challan)
            challan.dispatched_at = datetime.now(UTC)
        if action == "DELIVER":
            challan.delivered_at = datetime.now(UTC)
        old = challan.status
        challan.status = new_status
        await self.repository.save(challan)
        self.repository.audit(
            actor_id,
            action.lower(),
            "supply_challan",
            challan.id,
            {"status": old},
            {"status": new_status},
            reason,
        )
        return await self.repository.get_challan(challan.id)

    async def update_line(self, challan_id, line_id, payload, actor_id):
        challan = await self._challan(challan_id)
        if challan.status != "DRAFT":
            raise AppError(409, "challan_not_draft", "Only draft Challans can be edited.")
        existing = next((line for line in challan.lines if line.id == line_id), None)
        if existing is None:
            raise AppError(404, "challan_line_not_found", "Challan line does not exist.")
        old = {"quantity": str(existing.dispatched_quantity)}
        replacement = await self._build_line(
            challan,
            existing.line_number,
            payload,
        )
        for field in (
            "loa_item_id",
            "variation_line_id",
            "product_id",
            "description_snapshot",
            "hsn_snapshot",
            "unit_snapshot",
            "oem_snapshot",
            "model_snapshot",
            "product_model_id",
            "dispatched_quantity",
            "remarks",
        ):
            setattr(existing, field, getattr(replacement, field))
        await self.repository.save(challan)
        self.repository.audit(
            actor_id,
            "update",
            "supply_challan_line",
            existing.id,
            old,
            {"quantity": str(existing.dispatched_quantity)},
        )
        return await self.repository.get_challan(challan.id)

    async def acknowledge(self, challan_id: UUID, payload: AcknowledgementCreate, actor_id: UUID):
        challan = await self._challan(challan_id)
        if challan.status != "DELIVERED":
            raise AppError(
                409, "challan_not_delivered", "Only delivered Challans can be acknowledged."
            )
        if payload.acknowledged_date < challan.challan_date or (
            payload.acknowledged_date > datetime.now(UTC).date()
        ):
            raise AppError(
                422,
                "invalid_acknowledgement_date",
                "The acknowledgement date cannot be before the Challan date or in the future.",
            )
        challan.status = "ACKNOWLEDGED"
        challan.acknowledged_at = datetime.now(UTC)
        for key, value in payload.model_dump().items():
            setattr(challan, key, value)
        await self.repository.save(challan)
        self.repository.audit(
            actor_id,
            "acknowledge",
            "supply_challan",
            challan.id,
            {"status": "DELIVERED"},
            {
                "status": "ACKNOWLEDGED",
                **{
                    k: str(v) if k == "acknowledged_date" else v
                    for k, v in payload.model_dump().items()
                },
            },
            "Customer/Railway acknowledgement recorded",
        )
        return await self.repository.get_challan(challan.id)

    async def supply_position(self, loa_id: UUID):
        """Per LOA item: approved quantity, supplied (dispatched), in draft, and pending."""
        position = await self.contract_service.approved_position(loa_id)
        supplied = await self.repository.contract_quantity_by_status(loa_id, DISPATCHED_STATUSES)
        drafts = await self.repository.contract_quantity_by_status(loa_id, PENDING_STATUSES)
        result = []
        for item in position.lines:
            done = Decimal(supplied.get(item.contractual_item_id, 0))
            result.append(
                SupplyPositionLine(
                    contractual_item_id=item.contractual_item_id,
                    origin=item.origin,
                    item_number=item.item_number,
                    description=item.description,
                    unit=await self._unit_text(item),
                    hsn_code=await self._hsn_text(item.hsn_code_id),
                    approved_quantity=item.current_approved_quantity,
                    supplied_quantity=done,
                    in_draft_quantity=Decimal(drafts.get(item.contractual_item_id, 0)),
                    pending_quantity=item.current_approved_quantity - done,
                )
            )
        return result

    async def _unit_text(self, item):
        if item.unit_text:
            return item.unit_text
        unit = await self.repository.get(UnitOfMeasure, item.unit_id) if item.unit_id else None
        return unit.name if unit else None

    async def _hsn_text(self, hsn_code_id):
        hsn = await self.repository.get(HsnCode, hsn_code_id) if hsn_code_id else None
        return hsn.code if hsn else None

    async def _catalogue_values(self, product_model_id):
        """Make, model number and the category's HSN, read from the Product Catalogue."""
        model = await self.repository.get(ProductModel, product_model_id)
        if model is None or not model.is_active:
            raise AppError(422, "invalid_product_model", "The selected model is not available.")
        make = await self.repository.get(OemProfile, model.oem_profile_id)
        party = await self.repository.get(Party, make.party_id)
        category = (
            await self.repository.get(ProductCategory, model.category_id)
            if model.category_id
            else None
        )
        return (
            party.legal_name,
            model.model_number,
            await self._hsn_text(category.hsn_code_id if category else None),
        )

    async def _build_line(self, payload, number, line_payload):
        if payload.loa_id is None:
            raise AppError(422, "loa_required", "Select the LOA whose material is supplied.")
        source = line_payload.variation_line_id or line_payload.loa_item_id
        item = next(
            (
                line
                for line in (await self.contract_service.approved_position(payload.loa_id)).lines
                if line.contractual_item_id == source
            ),
            None,
        )
        if item is None:
            raise AppError(422, "invalid_loa_item", "The item does not belong to the selected LOA.")
        make, model, hsn = line_payload.make_text, line_payload.model_text, None
        if line_payload.product_model_id:
            make, model, hsn = await self._catalogue_values(line_payload.product_model_id)
        return SupplyChallanLine(
            line_number=number,
            loa_item_id=line_payload.loa_item_id,
            variation_line_id=line_payload.variation_line_id,
            product_id=item.product_id,
            product_model_id=line_payload.product_model_id,
            oem_snapshot=make,
            model_snapshot=model,
            description_snapshot=item.description,
            hsn_snapshot=hsn or await self._hsn_text(item.hsn_code_id),
            unit_snapshot=await self._unit_text(item) or "Nos",
            dispatched_quantity=line_payload.dispatched_quantity,
            remarks=line_payload.remarks,
        )

    async def _validate_dispatch(self, challan):
        contract_totals = defaultdict(lambda: Decimal("0"))
        for line in challan.lines:
            source = line.variation_line_id or line.loa_item_id
            if source:
                contract_totals[source] += line.dispatched_quantity
        validated_contracts = set()
        for line in challan.lines:
            if line.loa_item_id or line.variation_line_id:
                if challan.loa_id is None:
                    raise AppError(
                        422,
                        "loa_required",
                        "Contract-linked dispatch material requires an LOA.",
                    )
                await self.procurement_repository.lock_contract_source(
                    loa_item_id=line.loa_item_id, variation_line_id=line.variation_line_id
                )
                position = await self.contract_service.approved_position(challan.loa_id)
                source = line.variation_line_id or line.loa_item_id
                if source in validated_contracts:
                    continue
                validated_contracts.add(source)
                approved = next(
                    (
                        item.current_approved_quantity
                        for item in position.lines
                        if item.contractual_item_id == source
                    ),
                    None,
                )
                previous = Decimal(
                    await self.repository.dispatched_contract_quantity(
                        line.loa_item_id, line.variation_line_id, challan.id
                    )
                )
                if approved is None or previous + contract_totals[source] > approved:
                    raise AppError(
                        422,
                        "contract_dispatch_exceeded",
                        "Dispatch exceeds current approved contract quantity.",
                    )

    async def _default_customer(self, project, payload):
        """The project's customer; Railway work with none set goes to the one customer on file."""
        if project.customer_party_id:
            return project.customer_party_id
        customers = [
            party
            for party in await self.repository.active_customers()
            if any(role.role == "CUSTOMER" for role in party.roles)
        ]
        if payload.business_scope == "RAILWAY" and len(customers) == 1:
            return customers[0].id
        raise AppError(
            422,
            "customer_unknown",
            "Set the customer on the project before creating its challans.",
        )

    async def _bill_to(self, payload, loa):
        """Railway billing authority (Sr.DSTE): chosen, else the LOA's, else the division's."""
        if payload.business_scope != "RAILWAY":
            return None
        authority_id = payload.bill_to_authority_id or (loa.bill_to_authority_id if loa else None)
        if authority_id:
            bill_to = await self._get(RailwayAuthority, authority_id, "bill_to_authority")
            if not any(role.role == "BILL_TO" for role in bill_to.roles):
                raise AppError(
                    422,
                    "invalid_bill_to_authority",
                    "Selected Railway authority does not have the BILL_TO role.",
                )
            return bill_to
        candidates = [
            authority
            for authority in await self.repository.division_authorities(payload.railway_division_id)
            if authority.is_active and any(role.role == "BILL_TO" for role in authority.roles)
        ]
        return candidates[0] if len(candidates) == 1 else None

    async def _organization_snapshot(self, dispatch_from, on_date):
        values = await with_address(
            self.repository.session,
            snapshot(
                dispatch_from.organization,
                ("code", "legal_name", "trade_name", "pan", "email", "phone"),
            ),
            dispatch_from.organization_id,
        )
        gst = await self.procurement_repository.organization_gst(
            dispatch_from.organization_id, on_date
        )
        return {**values, "gstin": gst.gstin if gst else None}

    async def _next_number(self, division):
        """WC/DC/<division short code>/<NN>; general challans use the WC/DC/GEN series."""
        if division is None:
            return await self.procurement_repository.next_number("SUPPLY_CHALLAN")
        await self.repository.session.refresh(division, with_for_update=True)
        if not division.short_code:
            raise AppError(
                422,
                "division_short_code_missing",
                "Set the division's short code in Master Data before creating its challans.",
            )
        number = division.challan_next_number
        division.challan_next_number = number + 1
        await self.repository.session.flush()
        return f"WC/DC/{division.short_code}/{number:02d}"

    @staticmethod
    def _manual_delivery(manual):
        gstin = (manual.gstin or "").strip()
        return SimpleNamespace(
            label=manual.site,
            address_line_1=manual.address,
            address_line_2=None,
            city=None,
            district=None,
            state=manual.state,
            state_code=gstin[:2] if gstin[:2].isdigit() else None,
            postal_code=None,
            country=None,
            contact_name=manual.contact_person,
            phone=manual.phone,
            email=manual.email,
            is_active=True,
        )

    @staticmethod
    def _consignee_snapshot(consignee, manual):
        if consignee is not None:
            return snapshot(consignee, ("code", "name", "designation", "email", "phone"))
        if manual is not None:
            return {
                "name": manual.name,
                "gstin": manual.gstin,
                "state": manual.state,
                "contact_person": manual.contact_person,
                "email": manual.email,
                "phone": manual.phone,
                "site": manual.site,
                "manual": True,
            }
        return None

    async def _destination(self, payload):
        if payload.business_scope == "RAILWAY":
            division = await self._get(
                RailwayDivision, payload.railway_division_id, "railway_division"
            )
            if payload.manual_consignee is not None:
                return division, None, None
            consignee = await self._get(
                RailwayAuthority, payload.consignee_authority_id, "consignee"
            )
            if consignee.division_id != division.id or not any(
                role.role == "CONSIGNEE" for role in consignee.roles
            ):
                raise AppError(
                    422, "invalid_consignee", "Select a consignee for the Railway division."
                )
            delivery = await self._get(
                RailwayAuthorityAddress, payload.ship_to_railway_address_id, "railway_ship_to"
            )
            if delivery.authority_id != consignee.id:
                raise AppError(
                    422,
                    "invalid_delivery_address",
                    "Railway delivery address must belong to the consignee.",
                )
            return division, consignee, delivery
        return (
            None,
            None,
            await self._get(PartyAddress, payload.ship_to_party_address_id, "party_ship_to"),
        )

    async def _get(self, model, record_id, name):
        record = await self.repository.get(model, record_id)
        if record is None:
            raise AppError(
                422, f"invalid_{name}", f"Selected {name.replace('_', ' ')} does not exist."
            )
        return record

    async def _challan(self, challan_id):
        record = await self.repository.get_challan(challan_id)
        if record is None:
            raise AppError(404, "challan_not_found", "Supply Challan does not exist.")
        return record
