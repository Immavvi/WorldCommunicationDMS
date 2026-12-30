from decimal import Decimal
from uuid import uuid4

import pytest
from helpers import auth, login, master
from httpx import AsyncClient
from sqlalchemy import select
from test_procurement import foundation as procurement_foundation
from test_procurement import po_payload

from app.models.auth import AuditLog
from app.models.master_data import OrganizationAddress


async def dispatch_base(client, admin):
    """A non-Railway project with an LOA item, a customer store address and a dispatch-from
    address: everything a challan needs, with no purchase or receiving step."""
    data = await procurement_foundation(client, admin)
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        dispatch_from = await session.scalar(select(OrganizationAddress))
    item = (
        await client.post(
            f"/api/v1/loas/{data['loa']['id']}/items",
            json={
                "item_number": "2",
                "description": "Supplied item",
                "unit_id": data["unit"]["id"],
                "original_approved_quantity": "100",
                "contractual_rate": "100",
            },
            headers=auth(admin),
        )
    ).json()
    address = await master(
        client,
        admin,
        "party-addresses",
        {
            "party_id": data["customer"]["id"],
            "address_type": "SHIP_TO",
            "label": "Customer Store",
            "address_line_1": "Destination",
            "city": "Kolkata",
            "state": "West Bengal",
            "postal_code": "700003",
        },
    )
    return {
        "project_id": data["project"]["id"],
        "loa_id": data["loa"]["id"],
        "loa_item_id": item["id"],
        "customer_id": data["customer"]["id"],
        "dispatch_from_id": str(dispatch_from.id),
        "address": address,
    }


def payload(base, quantity="10"):
    return {
        "challan_date": "2026-08-26",
        "project_id": base["project_id"],
        "loa_id": base["loa_id"],
        "business_scope": "NON_RAILWAY",
        "customer_party_id": base["customer_id"],
        "ship_to_party_address_id": base["address"]["id"],
        "dispatch_from_address_id": base["dispatch_from_id"],
        "vehicle_number": "WB01AB1234",
        "lines": [{"dispatched_quantity": quantity, "loa_item_id": base["loa_item_id"]}],
    }


async def action(client, token, challan_id, name):
    return await client.post(
        f"/api/v1/supply-challans/{challan_id}/actions",
        json={"action": name, "reason": f"{name} test"},
        headers=auth(token),
    )


@pytest.mark.asyncio
async def test_variation_origin_contract_item_dispatch(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await procurement_foundation(client, admin)
    variation = (
        await client.post(
            f"/api/v1/loas/{data['loa']['id']}/variations",
            json={
                "reference_number": "VAR/DISPATCH",
                "variation_date": "2026-08-25",
                "lines": [
                    {
                        "description": "Variation-origin equipment",
                        "unit_id": data["unit"]["id"],
                        "direction": "POSITIVE",
                        "quantity": "3",
                        "rate": "50",
                    }
                ],
            },
            headers=auth(admin),
        )
    ).json()
    await client.post(
        f"/api/v1/variations/{variation['id']}/actions",
        json={"action": "APPROVE", "reason": "Approved new contractual item"},
        headers=auth(super_admin),
    )
    variation_line = variation["lines"][0]
    purchase = po_payload(data, "3")
    purchase["lines"][0].pop("loa_item_id")
    purchase["lines"][0]["variation_line_id"] = variation_line["id"]
    po = (await client.post("/api/v1/purchase-orders", json=purchase, headers=auth(admin))).json()
    for transition_name, token in (
        ("SUBMIT", admin),
        ("APPROVE", super_admin),
        ("ISSUE", super_admin),
    ):
        await client.post(
            f"/api/v1/purchase-orders/{po['id']}/actions",
            json={"action": transition_name, "reason": transition_name},
            headers=auth(token),
        )
    party_address = await master(
        client,
        admin,
        "party-addresses",
        {
            "party_id": data["customer"]["id"],
            "address_type": "SHIP_TO",
            "label": "Variation Destination",
            "address_line_1": "Customer Store",
            "city": "Kolkata",
            "state": "West Bengal",
            "postal_code": "700010",
        },
    )
    created = await client.post(
        "/api/v1/supply-challans",
        json={
            "challan_date": "2026-08-26",
            "project_id": data["project"]["id"],
            "loa_id": data["loa"]["id"],
            "business_scope": "NON_RAILWAY",
            "customer_party_id": data["customer"]["id"],
            "ship_to_party_address_id": party_address["id"],
            "dispatch_from_address_id": data["shipping"]["id"],
            "lines": [{"dispatched_quantity": "3", "variation_line_id": variation_line["id"]}],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    assert created.json()["lines"][0]["variation_line_id"] == variation_line["id"]
    await action(client, admin, created.json()["id"], "READY")
    dispatched = await action(client, admin, created.json()["id"], "DISPATCH")
    assert dispatched.status_code == 200, dispatched.text
    position = (
        await client.get(f"/api/v1/loas/{data['loa']['id']}/supply-position", headers=auth(admin))
    ).json()
    supplied = next(row for row in position if row["origin"] == "VARIATION")
    assert Decimal(supplied["supplied_quantity"]) == Decimal("3")
    assert Decimal(supplied["pending_quantity"]) == Decimal("0")


@pytest.mark.asyncio
async def test_railway_original_contract_dispatch_uses_safe_snapshots(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    customer = await master(
        client,
        admin,
        "parties",
        {"code": "RLY-D-C", "legal_name": "Railway Customer", "roles": ["CUSTOMER"]},
    )
    vendor = await master(
        client,
        admin,
        "parties",
        {"code": "RLY-D-V", "legal_name": "Secret Vendor", "roles": ["VENDOR"]},
    )
    zone = await master(client, admin, "railway-zones", {"code": "ER-D", "name": "Eastern Railway"})
    division = await master(
        client,
        admin,
        "railway-divisions",
        {"code": "SDAH-D", "name": "Sealdah", "zone_id": zone["id"], "short_code": "SDAH"},
    )
    authority = await master(
        client,
        admin,
        "railway-authorities",
        {
            "division_id": division["id"],
            "code": "RLY-CONS-D",
            "name": "Railway Consignee",
            "roles": ["CONSIGNEE", "BILL_TO"],
        },
    )
    railway_address = await master(
        client,
        admin,
        "railway-authority-addresses",
        {
            "authority_id": authority["id"],
            "label": "Railway Store",
            "address_line_1": "Platform Store",
            "city": "Kolkata",
            "state": "West Bengal",
            "postal_code": "700014",
        },
    )
    unit = await master(
        client,
        admin,
        "units",
        {"code": "RLY-NOS-D", "name": "Railway Numbers", "symbol": "Nos"},
    )
    organization = await master(
        client,
        admin,
        "organizations",
        {"code": "WC-RLY-D", "legal_name": "World Communication"},
    )
    addresses = []
    for kind, label_text in (("BILL_TO", "Office"), ("SHIP_TO", "Dispatch Store")):
        addresses.append(
            await master(
                client,
                admin,
                "organization-addresses",
                {
                    "organization_id": organization["id"],
                    "address_type": kind,
                    "label": label_text,
                    "address_line_1": label_text,
                    "city": "Kolkata",
                    "state": "West Bengal",
                    "postal_code": "700001",
                },
            )
        )
    project = (
        await client.post(
            "/api/v1/projects",
            json={
                "code": "RLY-D-P",
                "name": "Railway Dispatch",
                "customer_party_id": customer["id"],
                "business_scope": "RAILWAY",
                "railway_division_id": division["id"],
            },
            headers=auth(admin),
        )
    ).json()
    loa = (
        await client.post(
            "/api/v1/loas",
            json={
                "project_id": project["id"],
                "loa_number": "LOA/RLY/D",
                "loa_date": "2026-08-24",
            },
            headers=auth(admin),
        )
    ).json()
    loa_item = (
        await client.post(
            f"/api/v1/loas/{loa['id']}/items",
            json={
                "item_number": "1",
                "description": "Railway contract equipment",
                "unit_id": unit["id"],
                "original_approved_quantity": "5",
                "contractual_rate": "999.99",
            },
            headers=auth(admin),
        )
    ).json()
    po = (
        await client.post(
            "/api/v1/purchase-orders",
            json={
                "po_date": "2026-08-24",
                "vendor_party_id": vendor["id"],
                "project_id": project["id"],
                "loa_id": loa["id"],
                "organization_id": organization["id"],
                "billing_organization_address_id": addresses[0]["id"],
                "ship_to_organization_address_id": addresses[1]["id"],
                "tax_mode": "INTRA_STATE",
                "lines": [
                    {
                        "description": "Confidential purchase description",
                        "unit_id": unit["id"],
                        "ordered_quantity": "5",
                        "unit_rate": "123.45",
                        "cgst_percent": "9",
                        "sgst_percent": "9",
                        "loa_item_id": loa_item["id"],
                    }
                ],
            },
            headers=auth(admin),
        )
    ).json()
    for transition_name, token in (
        ("SUBMIT", admin),
        ("APPROVE", super_admin),
        ("ISSUE", super_admin),
    ):
        result = await client.post(
            f"/api/v1/purchase-orders/{po['id']}/actions",
            json={"action": transition_name, "reason": transition_name},
            headers=auth(token),
        )
        assert result.status_code == 200, result.text
    # BUG-056: a challan cannot go to a division other than the contract's own
    other_division = await master(
        client,
        admin,
        "railway-divisions",
        {"code": "OTH-D", "name": "Other Division", "zone_id": zone["id"], "short_code": "OTHD"},
    )
    other_authority = await master(
        client,
        admin,
        "railway-authorities",
        {
            "division_id": other_division["id"],
            "code": "OTH-CONS-D",
            "name": "Other Consignee",
            "roles": ["CONSIGNEE"],
        },
    )
    other_address = await master(
        client,
        admin,
        "railway-authority-addresses",
        {
            "authority_id": other_authority["id"],
            "label": "Other Store",
            "address_line_1": "Other Store",
            "city": "Kolkata",
            "state": "West Bengal",
            "postal_code": "700014",
        },
    )
    wrong_division = await client.post(
        "/api/v1/supply-challans",
        json={
            "challan_date": "2026-08-26",
            "project_id": project["id"],
            "loa_id": loa["id"],
            "business_scope": "RAILWAY",
            "customer_party_id": customer["id"],
            "railway_division_id": other_division["id"],
            "consignee_authority_id": other_authority["id"],
            "ship_to_railway_address_id": other_address["id"],
            "dispatch_from_address_id": addresses[1]["id"],
            "lines": [{"dispatched_quantity": "5", "loa_item_id": loa_item["id"]}],
        },
        headers=auth(admin),
    )
    assert wrong_division.status_code == 422, wrong_division.text
    assert wrong_division.json()["error"]["code"] == "division_mismatch"
    # A division without a short code cannot number a challan.
    cleared = await client.patch(
        f"/api/v1/master-data/railway-divisions/{division['id']}",
        json={"short_code": None},
        headers=auth(admin),
    )
    assert cleared.status_code == 200, cleared.text
    blocked = await client.post(
        "/api/v1/supply-challans",
        json={
            "challan_date": "2026-08-26",
            "project_id": project["id"],
            "loa_id": loa["id"],
            "business_scope": "RAILWAY",
            "customer_party_id": customer["id"],
            "railway_division_id": division["id"],
            "consignee_authority_id": authority["id"],
            "ship_to_railway_address_id": railway_address["id"],
            "dispatch_from_address_id": addresses[1]["id"],
            "lines": [{"dispatched_quantity": "5", "loa_item_id": loa_item["id"]}],
        },
        headers=auth(admin),
    )
    assert blocked.status_code == 422, blocked.text
    assert blocked.json()["error"]["code"] == "division_short_code_missing"
    restored = await client.patch(
        f"/api/v1/master-data/railway-divisions/{division['id']}",
        json={"short_code": "sdah"},
        headers=auth(admin),
    )
    assert restored.json()["data"]["short_code"] == "SDAH"
    created = await client.post(
        "/api/v1/supply-challans",
        json={
            "challan_date": "2026-08-26",
            "project_id": project["id"],
            "loa_id": loa["id"],
            "business_scope": "RAILWAY",
            "customer_party_id": customer["id"],
            "railway_division_id": division["id"],
            "consignee_authority_id": authority["id"],
            "bill_to_authority_id": authority["id"],
            "ship_to_railway_address_id": railway_address["id"],
            "dispatch_from_address_id": addresses[1]["id"],
            "lines": [{"dispatched_quantity": "3", "loa_item_id": loa_item["id"]}],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    record = created.json()
    assert record["challan_number"] == "WC/DC/SDAH/01"
    assert record["lines"][0]["loa_item_id"] == loa_item["id"]
    assert record["consignee_snapshot"]["name"] == "Railway Consignee"
    assert record["delivery_address_snapshot"]["address_line_1"] == "Platform Store"
    forbidden = ("unit_rate", "subtotal", "grand_total", "vendor_snapshot", "margin")
    assert not any(field in created.text.lower() for field in forbidden)
    await action(client, admin, record["id"], "READY")
    dispatched = await action(client, admin, record["id"], "DISPATCH")
    assert dispatched.status_code == 200, dispatched.text
    # Phase-wise supply straight against the LOA: description comes from the LOA item
    position = (
        await client.get(f"/api/v1/loas/{loa['id']}/supply-position", headers=auth(admin))
    ).json()
    assert Decimal(position[0]["approved_quantity"]) == Decimal("5")
    assert Decimal(position[0]["supplied_quantity"]) == Decimal("3")
    assert Decimal(position[0]["pending_quantity"]) == Decimal("2")

    def direct(quantity, **extra):
        return client.post(
            "/api/v1/supply-challans",
            json={
                "challan_date": "2026-08-27",
                "project_id": project["id"],
                "loa_id": loa["id"],
                "business_scope": "RAILWAY",
                "customer_party_id": customer["id"],
                "consignee_authority_id": authority["id"],
                "ship_to_railway_address_id": railway_address["id"],
                "dispatch_from_address_id": addresses[1]["id"],
                "lines": [
                    {"loa_item_id": loa_item["id"], "dispatched_quantity": quantity, **extra}
                ],
            },
            headers=auth(admin),
        )

    too_much = await direct("3")
    assert too_much.status_code == 422, too_much.text
    assert too_much.json()["error"]["code"] == "contract_dispatch_exceeded"
    hsn = await master(client, admin, "hsn-codes", {"code": "85176290", "description": "Switch"})
    category = await master(
        client,
        admin,
        "product-categories",
        {"code": "SW8", "name": "8 port", "hsn_code_id": hsn["id"]},
    )
    oem_party = await master(
        client, admin, "parties", {"code": "TPL", "legal_name": "TP-Link", "roles": ["OEM"]}
    )
    make = await master(client, admin, "oem-profiles", {"party_id": oem_party["id"]})
    catalogue_model = await master(
        client,
        admin,
        "product-models",
        {"oem_profile_id": make["id"], "category_id": category["id"], "model_number": "TL-SG108"},
    )
    second = await direct("2", product_model_id=catalogue_model["id"])
    assert second.status_code == 201, second.text
    assert second.json()["challan_number"] == "WC/DC/SDAH/02"
    line = second.json()["lines"][0]
    assert line["description_snapshot"] == loa_item["description"]
    # Make, model and the category's HSN come from the Product Catalogue
    assert (line["oem_snapshot"], line["model_snapshot"], line["hsn_snapshot"]) == (
        "TP-Link",
        "TL-SG108",
        "85176290",
    )
    await action(client, admin, second.json()["id"], "READY")
    assert (await action(client, admin, second.json()["id"], "DISPATCH")).status_code == 200
    position = (
        await client.get(f"/api/v1/loas/{loa['id']}/supply-position", headers=auth(admin))
    ).json()
    assert Decimal(position[0]["supplied_quantity"]) == Decimal("5")
    assert Decimal(position[0]["pending_quantity"]) == Decimal("0")
    again = await direct("1")
    assert again.json()["error"]["code"] == "contract_dispatch_exceeded"


@pytest.mark.asyncio
async def test_partial_dispatch_workflow_cancellation_and_confidentiality(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    base = await dispatch_base(client, admin)
    first = await client.post(
        "/api/v1/supply-challans", json=payload(base, "4"), headers=auth(admin)
    )
    assert first.status_code == 201, first.text
    record = first.json()
    assert record["challan_number"] == "WC/DC/GEN/01"
    assert record["status"] == "DRAFT"
    line_id = record["lines"][0]["id"]
    edited = await client.put(
        f"/api/v1/supply-challans/{record['id']}/lines/{line_id}",
        json={"dispatched_quantity": "4.2500", "loa_item_id": base["loa_item_id"]},
        headers=auth(admin),
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["lines"][0]["id"] == line_id
    forbidden_names = {"rate", "price", "cost", "tax", "margin", "vendor"}
    assert not any(name in first.text.lower() for name in forbidden_names)
    assert (await action(client, admin, record["id"], "READY")).status_code == 200
    dispatched = await action(client, admin, record["id"], "DISPATCH")
    assert dispatched.status_code == 200, dispatched.text
    position = (
        await client.get(f"/api/v1/loas/{base['loa_id']}/supply-position", headers=auth(admin))
    ).json()
    supplied = next(row for row in position if row["item_number"] == "2")
    assert Decimal(supplied["supplied_quantity"]) == Decimal("4.25")

    # The LOA item has 100 approved, so more than the remainder is refused when drafted
    over = await client.post(
        "/api/v1/supply-challans", json=payload(base, "96"), headers=auth(admin)
    )
    assert over.status_code == 422, over.text
    assert over.json()["error"]["code"] == "contract_dispatch_exceeded"
    assert (await action(client, admin, record["id"], "CANCEL")).status_code == 403
    cancelled = await action(client, super_admin, record["id"], "CANCEL")
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"

    async with client._session_factory() as session:  # type: ignore[attr-defined]
        actions = set(
            await session.scalars(
                select(AuditLog.action).where(AuditLog.entity_type == "supply_challan")
            )
        )
    assert {"assign_number", "create", "ready", "dispatch", "cancel"}.issubset(actions)


@pytest.mark.asyncio
async def test_delivery_acknowledgement_and_authorization(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    base = await dispatch_base(client, admin)
    created = await client.post(
        "/api/v1/supply-challans", json=payload(base, "2"), headers=auth(admin)
    )
    challan_id = created.json()["id"]
    await action(client, admin, challan_id, "READY")
    await action(client, admin, challan_id, "DISPATCH")
    delivered = await action(client, admin, challan_id, "DELIVER")
    assert delivered.json()["status"] == "DELIVERED"
    acknowledged = await client.post(
        f"/api/v1/supply-challans/{challan_id}/acknowledgement",
        json={
            "acknowledged_date": "2026-08-27",
            "receiving_authority_text": "Customer Store Officer",
            "acknowledgement_reference": "ACK-1",
        },
        headers=auth(admin),
    )
    assert acknowledged.status_code == 200
    assert acknowledged.json()["status"] == "ACKNOWLEDGED"
    assert (await client.get("/api/v1/supply-challans", headers={})).status_code == 401


def test_railway_challan_accepts_a_master_consignee_or_manual_details_but_not_both():
    from pydantic import ValidationError

    from app.schemas.dispatch import ChallanCreate

    base = {
        "challan_date": "2026-08-26",
        "project_id": str(uuid4()),
        "business_scope": "RAILWAY",
        "customer_party_id": str(uuid4()),
        "railway_division_id": str(uuid4()),
        "dispatch_from_address_id": str(uuid4()),
        "lines": [{"dispatched_quantity": "1", "loa_item_id": str(uuid4())}],
    }
    manual = {"name": "Store Keeper, Katihar", "address": "Yard Store, Katihar"}
    assert ChallanCreate(**base, manual_consignee=manual).manual_consignee.name
    with pytest.raises(ValidationError):
        ChallanCreate(**base)
    with pytest.raises(ValidationError):
        ChallanCreate(
            **base,
            manual_consignee=manual,
            consignee_authority_id=str(uuid4()),
            ship_to_railway_address_id=str(uuid4()),
        )
