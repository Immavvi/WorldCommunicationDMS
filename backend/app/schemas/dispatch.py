from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class AllocationCreate(BaseModel):
    material_receipt_line_id: UUID
    allocated_quantity: Decimal = Field(gt=0, max_digits=18, decimal_places=4)


class ChallanLineCreate(BaseModel):
    """One supplied item. Either an LOA/variation item (description from the LOA, quantity typed
    by the user) or, for legacy stock-backed lines, allocations of verified receipt lines."""

    dispatched_quantity: Decimal = Field(gt=0, max_digits=18, decimal_places=4)
    loa_item_id: UUID | None = None
    variation_line_id: UUID | None = None
    # Make / Model from the Product Catalogue, or typed when the product is not catalogued.
    product_model_id: UUID | None = None
    make_text: str | None = Field(default=None, max_length=255)
    model_text: str | None = Field(default=None, max_length=255)
    allocations: list[AllocationCreate] = Field(default_factory=list)
    remarks: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def source_and_allocations(self):
        if self.loa_item_id and self.variation_line_id:
            raise ValueError("A Challan line takes either an LOA item or a variation line.")
        if self.allocations:
            ids = [item.material_receipt_line_id for item in self.allocations]
            if len(ids) != len(set(ids)):
                raise ValueError("A receipt line may only be allocated once per Challan line.")
            total = sum((item.allocated_quantity for item in self.allocations), Decimal("0"))
            if total != self.dispatched_quantity:
                raise ValueError("Receipt allocations must equal dispatched quantity.")
        elif not (self.loa_item_id or self.variation_line_id):
            raise ValueError("Select the LOA item being supplied.")
        return self


class ManualConsignee(BaseModel):
    """Consignee typed in by hand when the master has no matching Railway authority."""

    name: str = Field(min_length=1, max_length=255)
    address: str = Field(min_length=1, max_length=1000)
    gstin: str | None = Field(default=None, max_length=15)
    state: str | None = Field(default=None, max_length=100)
    contact_person: str | None = Field(default=None, max_length=255)
    email: str | None = Field(default=None, max_length=320)
    phone: str | None = Field(default=None, max_length=50)
    site: str | None = Field(default=None, max_length=255)


class ChallanCreate(BaseModel):
    challan_date: date
    project_id: UUID
    loa_id: UUID | None = None
    business_scope: str = Field(pattern="^(RAILWAY|NON_RAILWAY)$")
    customer_party_id: UUID | None = None
    railway_division_id: UUID | None = None
    consignee_authority_id: UUID | None = None
    bill_to_authority_id: UUID | None = None
    ship_to_railway_address_id: UUID | None = None
    ship_to_party_address_id: UUID | None = None
    manual_consignee: ManualConsignee | None = None
    purchase_order_reference: str | None = Field(default=None, max_length=100)
    dispatch_from_address_id: UUID
    transporter: str | None = Field(default=None, max_length=255)
    vehicle_number: str | None = Field(default=None, max_length=50)
    transport_reference: str | None = Field(default=None, max_length=255)
    eway_bill_reference: str | None = Field(default=None, max_length=255)
    delivery_notes: str | None = Field(default=None, max_length=10000)
    special_instructions: str | None = Field(default=None, max_length=10000)
    remarks: str | None = Field(default=None, max_length=10000)
    lines: list[ChallanLineCreate] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_destination(self):
        if self.business_scope == "RAILWAY":
            from_master = self.consignee_authority_id and self.ship_to_railway_address_id
            if not from_master and not self.manual_consignee:
                raise ValueError(
                    "Select the consignee and delivery address from the masters, "
                    "or enter the consignee details manually."
                )
            if from_master and self.manual_consignee:
                raise ValueError("Use either a master consignee or manual consignee details.")
        elif not self.ship_to_party_address_id:
            raise ValueError("Non-Railway challans require a party ship-to address.")
        return self


class AllocationResponse(AllocationCreate):
    model_config = ConfigDict(from_attributes=True)
    id: UUID


class ChallanLineResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    line_number: int
    loa_item_id: UUID | None
    variation_line_id: UUID | None
    product_id: UUID | None
    description_snapshot: str
    hsn_snapshot: str | None
    unit_snapshot: str
    oem_snapshot: str | None
    model_snapshot: str | None
    product_model_id: UUID | None = None
    dispatched_quantity: Decimal
    remarks: str | None
    allocations: list[AllocationResponse]


class ChallanResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    challan_number: str
    challan_date: date
    project_id: UUID
    loa_id: UUID | None
    business_scope: str
    customer_party_id: UUID
    railway_division_id: UUID | None
    consignee_authority_id: UUID | None
    bill_to_authority_id: UUID | None
    status: str
    transporter: str | None
    vehicle_number: str | None
    transport_reference: str | None
    eway_bill_reference: str | None
    delivery_notes: str | None
    special_instructions: str | None
    remarks: str | None
    customer_snapshot: dict
    division_snapshot: dict | None
    consignee_snapshot: dict | None
    bill_to_snapshot: dict | None = None
    purchase_order_reference: str | None = None
    delivery_address_snapshot: dict
    dispatch_from_snapshot: dict
    organization_snapshot: dict
    project_name_snapshot: str | None
    project_work_reference_snapshot: str | None
    loa_number_snapshot: str | None
    loa_date_snapshot: date | None
    railway_zone_snapshot: str | None
    railway_division_snapshot: str | None
    acknowledged_date: date | None
    receiving_authority_text: str | None
    acknowledgement_reference: str | None
    acknowledgement_remarks: str | None
    created_by_user_id: UUID
    created_at: datetime
    updated_at: datetime
    lines: list[ChallanLineResponse]


class ChallanAction(BaseModel):
    action: str = Field(pattern="^(READY|DISPATCH|DELIVER|CANCEL)$")
    reason: str = Field(min_length=1, max_length=500)


class AcknowledgementCreate(BaseModel):
    acknowledged_date: date
    receiving_authority_text: str = Field(min_length=1, max_length=255)
    acknowledgement_reference: str | None = Field(default=None, max_length=255)
    acknowledgement_remarks: str | None = Field(default=None, max_length=10000)


class DispatchAvailability(BaseModel):
    material_receipt_line_id: UUID
    description: str
    unit: str
    contractual_item_id: UUID | None
    contract_origin: str | None
    verified_accepted_quantity: Decimal
    allocated_dispatched_quantity: Decimal
    available_quantity: Decimal
    approved_contract_quantity: Decimal | None
    previously_dispatched_contract_quantity: Decimal
    remaining_contract_quantity: Decimal | None


class SupplyPositionLine(BaseModel):
    contractual_item_id: UUID
    origin: str
    item_number: str
    description: str
    unit: str | None
    hsn_code: str | None
    approved_quantity: Decimal
    supplied_quantity: Decimal
    in_draft_quantity: Decimal
    pending_quantity: Decimal
