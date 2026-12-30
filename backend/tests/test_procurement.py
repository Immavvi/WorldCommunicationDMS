from decimal import Decimal
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.auth import AuditLog
from app.models.master_data import Loa


async def login(client: AsyncClient, email: str, password: str) -> str:
    response = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def master(client, token, resource, data):
    response = await client.post(f"/api/v1/master-data/{resource}", json=data, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


async def foundation(client: AsyncClient, token: str):
    customer = await master(
        client,
        token,
        "parties",
        {"code": "BUY-CUST", "legal_name": "Customer", "roles": ["CUSTOMER"]},
    )
    vendor = await master(
        client,
        token,
        "parties",
        {"code": "VENDOR-1", "legal_name": "Original Vendor", "roles": ["VENDOR"]},
    )
    oem = await master(
        client,
        token,
        "parties",
        {"code": "OEM-P5", "legal_name": "Original OEM", "roles": ["OEM"]},
    )
    oem_profile = await master(
        client,
        token,
        "oem-profiles",
        {"party_id": oem["id"], "manufacturer_code": "OEM-P5"},
    )
    product_model = await master(
        client,
        token,
        "product-models",
        {
            "oem_profile_id": oem_profile["id"],
            "model_number": "MODEL-OLD",
            "name": "Original Model",
        },
    )
    unit = await master(
        client, token, "units", {"code": "NOS-P5", "name": "Numbers P5", "symbol": "Nos"}
    )
    organization = await master(
        client, token, "organizations", {"code": "WC-P5", "legal_name": "World Communication"}
    )
    billing = await master(
        client,
        token,
        "organization-addresses",
        {
            "organization_id": organization["id"],
            "address_type": "BILL_TO",
            "label": "Billing",
            "address_line_1": "Old billing",
            "city": "Kolkata",
            "state": "West Bengal",
            "state_code": "19",
            "postal_code": "700001",
        },
    )
    shipping = await master(
        client,
        token,
        "organization-addresses",
        {
            "organization_id": organization["id"],
            "address_type": "SHIP_TO",
            "label": "Warehouse",
            "address_line_1": "Old warehouse",
            "city": "Kolkata",
            "state": "West Bengal",
            "state_code": "19",
            "postal_code": "700002",
        },
    )
    project = (
        await client.post(
            "/api/v1/projects",
            json={
                "code": "P5-PROJ",
                "name": "Procurement Project",
                "customer_party_id": customer["id"],
                "business_scope": "NON_RAILWAY",
            },
            headers=auth(token),
        )
    ).json()
    loa = (
        await client.post(
            "/api/v1/loas",
            json={"project_id": project["id"], "loa_number": "LOA/P5", "loa_date": "2026-08-24"},
            headers=auth(token),
        )
    ).json()
    item = (
        await client.post(
            f"/api/v1/loas/{loa['id']}/items",
            json={
                "item_number": "1",
                "description": "Contract item",
                "unit_id": unit["id"],
                "original_approved_quantity": "100",
                "contractual_rate": "20",
            },
            headers=auth(token),
        )
    ).json()
    return {
        "customer": customer,
        "vendor": vendor,
        "oem": oem,
        "product_model": product_model,
        "unit": unit,
        "organization": organization,
        "billing": billing,
        "shipping": shipping,
        "project": project,
        "loa": loa,
        "item": item,
    }


def po_payload(data, quantity="40", tax_mode="INTRA_STATE"):
    return {
        "po_date": "2026-08-24",
        "vendor_party_id": data["vendor"]["id"],
        "project_id": data["project"]["id"],
        "loa_id": data["loa"]["id"],
        "organization_id": data["organization"]["id"],
        "billing_organization_address_id": data["billing"]["id"],
        "ship_to_organization_address_id": data["shipping"]["id"],
        "tax_mode": tax_mode,
        "lines": [
            {
                "description": "Purchased snapshot",
                "product_model_id": data["product_model"]["id"],
                "unit_id": data["unit"]["id"],
                "ordered_quantity": quantity,
                "unit_rate": "33.33",
                "discount_percent": "10",
                "cgst_percent": "9" if tax_mode == "INTRA_STATE" else "0",
                "sgst_percent": "9" if tax_mode == "INTRA_STATE" else "0",
                "igst_percent": "18" if tax_mode == "INTER_STATE" else "0",
                "loa_item_id": data["item"]["id"],
            }
        ],
    }


@pytest.mark.asyncio
async def test_requirement_po_totals_numbering_snapshots_and_workflow(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await foundation(client, admin)
    requirement = await client.post(
        "/api/v1/procurement-requirements",
        json={
            "project_id": data["project"]["id"],
            "loa_id": data["loa"]["id"],
            "requirement_date": "2026-08-24",
            "lines": [
                {
                    "description": "Required item",
                    "unit_id": data["unit"]["id"],
                    "required_quantity": "100",
                    "loa_item_id": data["item"]["id"],
                }
            ],
        },
        headers=auth(admin),
    )
    assert requirement.status_code == 201, requirement.text
    assert requirement.json()["requirement_number"] == "PR-000001"

    first = await client.post("/api/v1/purchase-orders", json=po_payload(data), headers=auth(admin))
    assert first.status_code == 201, first.text
    po = first.json()
    assert po["po_number"] == "PO-000001"
    assert po["subtotal"] == "1333.20"
    assert po["discount_amount"] == "133.32"
    assert po["taxable_amount"] == "1199.88"
    assert po["cgst_amount"] == "107.99" and po["sgst_amount"] == "107.99"
    assert po["grand_total"] == "1416.00"
    assert po["shipping_address_snapshot"]["address_line_1"] == "Old warehouse"
    assert po["vendor_snapshot"]["legal_name"] == "Original Vendor"
    assert po["project_name_snapshot"] == "Procurement Project"
    assert po["loa_number_snapshot"] == "LOA/P5"
    assert po["loa_date_snapshot"] == "2026-08-24"
    assert po["project_id"] == data["project"]["id"]
    assert po["loa_id"] == data["loa"]["id"]
    assert po["lines"][0]["oem_snapshot"] == "Original OEM"
    assert po["lines"][0]["model_snapshot"] == "MODEL-OLD - Original Model"

    edited_line = po_payload(data)["lines"][0]
    edited_line["unit_rate"] = "33.34"
    edited = await client.put(
        f"/api/v1/purchase-orders/{po['id']}/lines/{po['lines'][0]['id']}",
        json=edited_line,
        headers=auth(admin),
    )
    assert edited.status_code == 200, edited.text
    po = edited.json()
    assert po["lines"][0]["unit_rate"] == "33.34"

    submitted = await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "SUBMIT", "reason": "Ready"},
        headers=auth(admin),
    )
    assert submitted.status_code == 200
    denied = await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "APPROVE", "reason": "Self"},
        headers=auth(admin),
    )
    assert denied.status_code == 403
    approved = await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "APPROVE", "reason": "Approved"},
        headers=auth(super_admin),
    )
    assert approved.status_code == 200
    issued = await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "ISSUE", "reason": "Issued to vendor"},
        headers=auth(super_admin),
    )
    assert issued.status_code == 200
    commitments = (
        await client.get(
            f"/api/v1/loas/{data['loa']['id']}/procurement-commitments", headers=auth(admin)
        )
    ).json()
    assert commitments[0]["committed_quantity"] == "40.0000"
    assert commitments[0]["remaining_quantity"] == "60.0000"

    changed = await client.patch(
        f"/api/v1/master-data/organization-addresses/{data['shipping']['id']}",
        json={"address_line_1": "New warehouse"},
        headers=auth(admin),
    )
    assert changed.status_code == 200
    assert (
        await client.patch(
            f"/api/v1/master-data/parties/{data['vendor']['id']}",
            json={"legal_name": "Renamed Vendor"},
            headers=auth(admin),
        )
    ).status_code == 200
    assert (
        await client.patch(
            f"/api/v1/master-data/parties/{data['oem']['id']}",
            json={"legal_name": "Renamed OEM"},
            headers=auth(admin),
        )
    ).status_code == 200
    assert (
        await client.patch(
            f"/api/v1/master-data/product-models/{data['product_model']['id']}",
            json={"model_number": "MODEL-NEW", "name": "Renamed Model"},
            headers=auth(admin),
        )
    ).status_code == 200
    assert (
        await client.patch(
            f"/api/v1/projects/{data['project']['id']}",
            json={"name": "Renamed Project"},
            headers=auth(admin),
        )
    ).status_code == 200
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        current_loa = await session.get(Loa, UUID(data["loa"]["id"]))
        current_loa.loa_number = "LOA/CHANGED"
        await session.commit()
    unchanged = (
        await client.get(f"/api/v1/purchase-orders/{po['id']}", headers=auth(admin))
    ).json()
    assert unchanged["shipping_address_snapshot"]["address_line_1"] == "Old warehouse"
    assert unchanged["vendor_snapshot"]["legal_name"] == "Original Vendor"
    assert unchanged["project_name_snapshot"] == "Procurement Project"
    assert unchanged["loa_number_snapshot"] == "LOA/P5"
    assert unchanged["lines"][0]["oem_snapshot"] == "Original OEM"
    assert unchanged["lines"][0]["model_snapshot"] == "MODEL-OLD - Original Model"

    current = await client.post(
        "/api/v1/purchase-orders",
        json=po_payload(data, "1"),
        headers=auth(admin),
    )
    assert current.status_code == 201, current.text
    assert current.json()["vendor_snapshot"]["legal_name"] == "Renamed Vendor"
    assert current.json()["project_name_snapshot"] == "Renamed Project"
    assert current.json()["loa_number_snapshot"] == "LOA/CHANGED"
    assert current.json()["lines"][0]["oem_snapshot"] == "Renamed OEM"
    assert current.json()["lines"][0]["model_snapshot"] == "MODEL-NEW - Renamed Model"

    async with client._session_factory() as session:  # type: ignore[attr-defined]
        actions = list(
            await session.scalars(select(AuditLog.action).where(AuditLog.entity_id == po["id"]))
        )
        assert {"assign_number", "create", "submit", "approve", "issue"}.issubset(actions)
        line_actions = list(
            await session.scalars(
                select(AuditLog.action).where(
                    AuditLog.entity_id == po["lines"][0]["id"],
                    AuditLog.entity_type == "purchase_order_line",
                )
            )
        )
        assert "update_line" in line_actions


@pytest.mark.asyncio
async def test_partial_commitment_overcommit_cancel_and_igst(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await foundation(client, admin)

    async def create_submit_approve(quantity, tax_mode="INTER_STATE"):
        po = (
            await client.post(
                "/api/v1/purchase-orders",
                json=po_payload(data, quantity, tax_mode),
                headers=auth(admin),
            )
        ).json()
        await client.post(
            f"/api/v1/purchase-orders/{po['id']}/actions",
            json={"action": "SUBMIT", "reason": "Ready"},
            headers=auth(admin),
        )
        response = await client.post(
            f"/api/v1/purchase-orders/{po['id']}/actions",
            json={"action": "APPROVE", "reason": "Approved"},
            headers=auth(super_admin),
        )
        return po, response

    first, approved = await create_submit_approve("40")
    assert approved.status_code == 200
    assert approved.json()["igst_amount"] == "215.98"
    second, approved = await create_submit_approve("30")
    assert approved.status_code == 200
    third, approved = await create_submit_approve("31")
    assert approved.status_code == 422
    cancelled = await client.post(
        f"/api/v1/purchase-orders/{second['id']}/actions",
        json={"action": "CANCEL", "reason": "No longer required"},
        headers=auth(super_admin),
    )
    assert cancelled.status_code == 200
    replacement, approved = await create_submit_approve("60")
    assert approved.status_code == 200
    assert (
        len({first["po_number"], second["po_number"], third["po_number"], replacement["po_number"]})
        == 4
    )


@pytest.mark.asyncio
async def test_vendor_validation_and_variation_origin_commitment(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await foundation(client, admin)
    data["vendor"] = data["customer"]
    denied = await client.post(
        "/api/v1/purchase-orders", json=po_payload(data, "1"), headers=auth(admin)
    )
    assert denied.status_code == 422
    data["vendor"] = await master(
        client,
        admin,
        "parties",
        {"code": "VENDOR-2", "legal_name": "Vendor 2", "roles": ["VENDOR"]},
    )
    variation = (
        await client.post(
            f"/api/v1/loas/{data['loa']['id']}/variations",
            json={
                "reference_number": "VAR/NEW-P5",
                "variation_date": "2026-08-24",
                "lines": [
                    {
                        "description": "Variation item",
                        "unit_id": data["unit"]["id"],
                        "direction": "POSITIVE",
                        "quantity": "10",
                        "rate": "10",
                    }
                ],
            },
            headers=auth(admin),
        )
    ).json()
    await client.post(
        f"/api/v1/variations/{variation['id']}/actions",
        json={"action": "APPROVE", "reason": "Approved"},
        headers=auth(super_admin),
    )
    payload = po_payload(data, "10")
    payload["lines"][0].pop("loa_item_id")
    payload["lines"][0]["variation_line_id"] = variation["lines"][0]["id"]
    po = (await client.post("/api/v1/purchase-orders", json=payload, headers=auth(admin))).json()
    await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "SUBMIT", "reason": "Ready"},
        headers=auth(admin),
    )
    approved = await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "APPROVE", "reason": "Approved"},
        headers=auth(super_admin),
    )
    assert approved.status_code == 200, approved.text
    commitments = (
        await client.get(
            f"/api/v1/loas/{data['loa']['id']}/procurement-commitments", headers=auth(admin)
        )
    ).json()
    variation_commitment = next(item for item in commitments if item["origin"] == "VARIATION")
    assert variation_commitment["remaining_quantity"] == "0.0000"


@pytest.mark.asyncio
async def test_multiple_lines_and_purchase_terms_version_snapshot(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    terms_set = await master(
        client,
        admin,
        "terms-condition-sets",
        {"code": "PO-TC", "name": "Purchase Terms", "context": "PURCHASE"},
    )
    version = await client.post(
        f"/api/v1/master-data/terms-condition-sets/{terms_set['id']}/versions",
        json={"content": "Payment and delivery terms v1", "effective_from": "2026-08-24"},
        headers=auth(admin),
    )
    assert version.status_code == 201
    payload = po_payload(data, "2", "INTER_STATE")
    payload["terms_version_id"] = version.json()["id"]
    second = dict(payload["lines"][0])
    second.update({"description": "Second PO line", "ordered_quantity": "3", "unit_rate": "10"})
    second.pop("loa_item_id")
    payload["lines"].append(second)
    response = await client.post("/api/v1/purchase-orders", json=payload, headers=auth(admin))
    assert response.status_code == 201, response.text
    po = response.json()
    assert len(po["lines"]) == 2
    assert po["terms_snapshot"]["version"] == 1
    assert po["terms_snapshot"]["content"] == "Payment and delivery terms v1"


@pytest.mark.asyncio
async def test_po_keeps_delivery_terms_special_instructions_and_free_text_model_number(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    payload = po_payload(data, "7", "INTER_STATE")
    payload["delivery_date"] = "2026-12-20"
    payload["delivery_terms"] = "Ex-Works"
    payload["special_instructions"] = "RITES fee will be borne by World Communication"
    payload["lines"][0]["model_number"] = "CYGNUS 845P"
    payload["lines"][0].pop("loa_item_id", None)
    payload["lines"][0].pop("product_model_id", None)
    response = await client.post("/api/v1/purchase-orders", json=payload, headers=auth(admin))
    assert response.status_code == 201, response.text
    po = response.json()
    assert po["delivery_terms"] == "Ex-Works"
    assert po["delivery_date"] == "2026-12-20"
    assert po["special_instructions"].startswith("RITES fee")
    assert po["lines"][0]["model_snapshot"] == "CYGNUS 845P"


@pytest.mark.asyncio
async def test_oem_can_be_the_supplier_and_an_office_address_can_be_billed_and_shipped(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    office = await master(
        client,
        admin,
        "organization-addresses",
        {
            "organization_id": data["organization"]["id"],
            "address_type": "OFFICE",
            "label": "Katihar office",
            "address_line_1": "Girls School Road",
            "city": "Katihar",
            "state": "Bihar",
            "state_code": "10",
            "postal_code": "854105",
        },
    )
    payload = po_payload(data, "1", "INTER_STATE")
    payload["vendor_party_id"] = data["oem"]["id"]
    payload["billing_organization_address_id"] = office["id"]
    payload["ship_to_organization_address_id"] = office["id"]
    response = await client.post("/api/v1/purchase-orders", json=payload, headers=auth(admin))
    assert response.status_code == 201, response.text
    assert response.json()["vendor_snapshot"]["legal_name"] == "Original OEM"

    customer = dict(payload, vendor_party_id=data["customer"]["id"])
    rejected = await client.post("/api/v1/purchase-orders", json=customer, headers=auth(admin))
    assert rejected.status_code == 422


@pytest.mark.asyncio
async def test_courier_charges_are_taxed_at_18_percent_in_both_tax_modes(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    inter = po_payload(data, "7", "INTER_STATE")
    inter["lines"][0]["unit_rate"] = "102000"
    inter["lines"][0]["igst_percent"] = "18"
    inter["lines"][0]["discount_percent"] = "0"
    inter["courier_charges"] = "1000.00"
    response = await client.post("/api/v1/purchase-orders", json=inter, headers=auth(admin))
    assert response.status_code == 201, response.text
    po = response.json()
    assert po["subtotal"] == "714000.00"
    assert po["courier_charges"] == "1000.00"
    assert po["taxable_amount"] == "715000.00"
    assert po["igst_amount"] == "128700.00"  # 18% of 714000 + 18% of 1000
    assert po["grand_total"] == "843700.00"

    intra = po_payload(data, "1", "INTRA_STATE")
    intra["lines"][0]["unit_rate"] = "100"
    intra["lines"][0]["discount_percent"] = "0"
    intra["lines"][0]["cgst_percent"] = "9"
    intra["lines"][0]["sgst_percent"] = "9"
    intra["courier_charges"] = "50.00"
    second = await client.post("/api/v1/purchase-orders", json=intra, headers=auth(admin))
    assert second.status_code == 201, second.text
    po = second.json()
    assert po["cgst_amount"] == "13.50"  # 9 on the item + 4.50 on courier
    assert po["sgst_amount"] == "13.50"
    assert po["igst_amount"] == "0.00"
    assert po["grand_total"] == "177.00"  # 100 + 50 + 27 GST

    none = po_payload(data, "1", "INTER_STATE")
    third = await client.post("/api/v1/purchase-orders", json=none, headers=auth(admin))
    assert third.json()["courier_charges"] == "0.00"
    negative = dict(none, courier_charges="-1")
    rejected = await client.post("/api/v1/purchase-orders", json=negative, headers=auth(admin))
    assert rejected.status_code == 422


@pytest.mark.asyncio
async def test_mistaken_purchase_order_can_be_deleted_with_confirmation_and_audit(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await foundation(client, admin)
    po = (
        await client.post(
            "/api/v1/purchase-orders", json=po_payload(data, "10"), headers=auth(admin)
        )
    ).json()
    url = f"/api/v1/purchase-orders/{po['id']}/delete"
    wrong = await client.post(
        url, json={"reason": "Entered by mistake", "confirm_po_number": "PO-X"}, headers=auth(admin)
    )
    assert wrong.status_code == 422
    deleted = await client.post(
        url,
        json={"reason": "Entered by mistake", "confirm_po_number": po["po_number"]},
        headers=auth(admin),
    )
    assert deleted.status_code == 204
    gone = await client.get(f"/api/v1/purchase-orders/{po['id']}", headers=auth(admin))
    assert gone.status_code == 404
    # The committed quantity is released again.
    again = await client.post(
        "/api/v1/purchase-orders", json=po_payload(data, "10"), headers=auth(admin)
    )
    assert again.status_code == 201
    assert again.json()["po_number"] != po["po_number"]
    # An issued order can only be cancelled, never deleted.
    other = again.json()
    for action, token in (("SUBMIT", admin), ("APPROVE", super_admin), ("ISSUE", super_admin)):
        await client.post(
            f"/api/v1/purchase-orders/{other['id']}/actions",
            json={"action": action, "reason": "x"},
            headers=auth(token),
        )
    refused = await client.post(
        f"/api/v1/purchase-orders/{other['id']}/delete",
        json={"reason": "Entered by mistake", "confirm_po_number": other["po_number"]},
        headers=auth(super_admin),
    )
    assert refused.status_code == 409


@pytest.mark.asyncio
async def test_closed_purchase_order_can_be_cancelled_by_super_admin_only(client: AsyncClient):
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    po = (
        await client.post(
            "/api/v1/purchase-orders", json=po_payload(data, "5"), headers=auth(admin)
        )
    ).json()
    url = f"/api/v1/purchase-orders/{po['id']}/actions"
    for action in ("SUBMIT", "APPROVE", "ISSUE", "CLOSE"):
        step = await client.post(
            url, json={"action": action, "reason": "x"}, headers=auth(super_admin)
        )
        assert step.status_code == 200, step.text
    assert step.json()["status"] == "CLOSED"
    denied = await client.post(
        url, json={"action": "CANCEL", "reason": "not approved"}, headers=auth(admin)
    )
    assert denied.status_code == 403
    cancelled = await client.post(
        url,
        json={"action": "CANCEL", "reason": "Management did not approve"},
        headers=auth(super_admin),
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"


@pytest.mark.asyncio
async def test_closed_purchase_order_can_be_reopened_by_super_admin_only(client: AsyncClient):
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    po = (
        await client.post(
            "/api/v1/purchase-orders", json=po_payload(data, "5"), headers=auth(admin)
        )
    ).json()
    url = f"/api/v1/purchase-orders/{po['id']}/actions"
    for action in ("SUBMIT", "APPROVE", "ISSUE", "CLOSE"):
        await client.post(url, json={"action": action, "reason": "x"}, headers=auth(super_admin))
    body = {"action": "REOPEN", "reason": "Management approved"}
    assert (await client.post(url, json=body, headers=auth(admin))).status_code == 403
    no_reason = {"action": "REOPEN", "reason": " "}
    assert (await client.post(url, json=no_reason, headers=auth(super_admin))).status_code == 422
    reopened = await client.post(url, json=body, headers=auth(super_admin))
    assert reopened.status_code == 200, reopened.text
    assert reopened.json()["status"] == "ISSUED"
    again = await client.post(url, json=body, headers=auth(super_admin))
    assert again.status_code == 409


@pytest.mark.asyncio
async def test_super_admin_can_approve_their_own_purchase_order(client: AsyncClient):
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    po = (
        await client.post(
            "/api/v1/purchase-orders", json=po_payload(data, "5"), headers=auth(super_admin)
        )
    ).json()
    for action in ("SUBMIT", "APPROVE"):
        response = await client.post(
            f"/api/v1/purchase-orders/{po['id']}/actions",
            json={"action": action, "reason": action},
            headers=auth(super_admin),
        )
        assert response.status_code == 200
    assert response.json()["status"] == "APPROVED"


@pytest.mark.asyncio
async def test_requirement_self_approval_and_po_against_requirement_and_unit_rules(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await foundation(client, admin)
    requirement = (
        await client.post(
            "/api/v1/procurement-requirements",
            json={
                "project_id": data["project"]["id"],
                "loa_id": data["loa"]["id"],
                "requirement_date": "2026-08-24",
                "lines": [
                    {
                        "description": "Required item",
                        "unit_id": data["unit"]["id"],
                        "required_quantity": "50",
                        "loa_item_id": data["item"]["id"],
                    }
                ],
            },
            headers=auth(admin),
        )
    ).json()
    url = f"/api/v1/procurement-requirements/{requirement['id']}/actions"
    submit = await client.post(url, json={"action": "SUBMIT", "reason": "t"}, headers=auth(admin))
    assert submit.status_code == 200, submit.text
    denied = await client.post(url, json={"action": "APPROVE", "reason": "t"}, headers=auth(admin))
    assert denied.status_code == 403

    body = po_payload(data, quantity="10")
    body["procurement_requirement_id"] = requirement["id"]
    unapproved = await client.post("/api/v1/purchase-orders", json=body, headers=auth(admin))
    assert unapproved.status_code == 422
    assert unapproved.json()["error"]["code"] == "requirement_not_approved"

    approved = await client.post(
        url, json={"action": "APPROVE", "reason": "t"}, headers=auth(super_admin)
    )
    assert approved.status_code == 200, approved.text
    too_many = po_payload(data, quantity="60")
    too_many["procurement_requirement_id"] = requirement["id"]
    over = await client.post("/api/v1/purchase-orders", json=too_many, headers=auth(admin))
    assert over.status_code == 422
    assert over.json()["error"]["code"] == "requirement_quantity_exceeded"
    ok = await client.post("/api/v1/purchase-orders", json=body, headers=auth(admin))
    assert ok.status_code == 201, ok.text
    # an approved requirement that a live PO uses cannot be cancelled
    blocked = await client.post(
        url, json={"action": "CANCEL", "reason": "no longer needed"}, headers=auth(admin)
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "requirement_in_use"

    metre = await master(
        client, admin, "units", {"code": "MTR-P5", "name": "Metre P5", "symbol": "m"}
    )
    wrong_unit = po_payload(data)
    wrong_unit["lines"][0]["unit_id"] = metre["id"]
    mismatch = await client.post("/api/v1/purchase-orders", json=wrong_unit, headers=auth(admin))
    assert mismatch.status_code == 422
    assert mismatch.json()["error"]["code"] == "unit_mismatch"


@pytest.mark.asyncio
async def test_courier_tax_split_keeps_cgst_and_sgst_equal(client: AsyncClient):
    """BUG-100: an odd paisa must not make CGST and SGST differ."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    body = po_payload(data, quantity="1")
    body["courier_charges"] = "1100.07"  # 18% = 198.0126 -> halves of 99.01
    po = (await client.post("/api/v1/purchase-orders", json=body, headers=auth(admin))).json()
    assert po["cgst_amount"] == po["sgst_amount"]


@pytest.mark.asyncio
async def test_fractional_quantity_refused_for_a_whole_number_unit(client: AsyncClient):
    """BUG-098."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    refused = await client.post(
        "/api/v1/purchase-orders", json=po_payload(data, quantity="1.5"), headers=auth(admin)
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "quantity_decimals"


@pytest.mark.asyncio
async def test_unused_approved_requirement_can_be_cancelled_with_a_reason(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await foundation(client, admin)
    requirement = (
        await client.post(
            "/api/v1/procurement-requirements",
            json={
                "project_id": data["project"]["id"],
                "loa_id": data["loa"]["id"],
                "requirement_date": "2026-08-24",
                "lines": [
                    {
                        "description": "Item",
                        "unit_id": data["unit"]["id"],
                        "required_quantity": "5",
                        "loa_item_id": data["item"]["id"],
                    }
                ],
            },
            headers=auth(admin),
        )
    ).json()
    url = f"/api/v1/procurement-requirements/{requirement['id']}/actions"
    for action, token in (("SUBMIT", admin), ("APPROVE", super_admin)):
        step = await client.post(url, json={"action": action, "reason": "t"}, headers=auth(token))
        assert step.status_code == 200, step.text
    cancelled = await client.post(
        url, json={"action": "CANCEL", "reason": "ordered elsewhere"}, headers=auth(admin)
    )
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "CANCELLED"


@pytest.mark.asyncio
async def test_vendor_payments_and_project_cost_view(client: AsyncClient):
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    po = (
        await client.post(
            "/api/v1/purchase-orders", json=po_payload(data, "5"), headers=auth(admin)
        )
    ).json()
    pay_url = f"/api/v1/purchase-orders/{po['id']}/payments"
    body = {"amount": "100.00", "paid_on": "2026-12-30", "payment_mode": "NEFT"}
    # not payable until the PO is issued
    early = await client.post(pay_url, json=body, headers=auth(super_admin))
    assert early.status_code == 409 and early.json()["error"]["code"] == "po_not_payable"
    # cost view ignores unissued orders
    costs = await client.get("/api/v1/finance/project-costs", headers=auth(super_admin))
    assert costs.status_code == 200 and costs.json() == []
    for action in ("SUBMIT", "APPROVE", "ISSUE"):
        await client.post(
            f"/api/v1/purchase-orders/{po['id']}/actions",
            json={"action": action, "reason": "x"},
            headers=auth(super_admin),
        )
    # Finance only: ADMIN cannot see or record vendor payments
    assert (await client.post(pay_url, json=body, headers=auth(admin))).status_code == 403
    assert (
        await client.get("/api/v1/finance/project-costs", headers=auth(admin))
    ).status_code == 403
    ok = await client.post(pay_url, json=body, headers=auth(super_admin))
    assert ok.status_code == 201, ok.text
    too_much = await client.post(
        pay_url, json={**body, "amount": "99999999.00"}, headers=auth(super_admin)
    )
    assert too_much.status_code == 409
    assert too_much.json()["error"]["code"] == "payment_exceeds_payable"
    listing = (await client.get(pay_url, headers=auth(super_admin))).json()
    assert listing["paid"] == "100.00"
    assert listing["payable"] == str(Decimal(po["grand_total"]) - Decimal("100.00"))
    # a PO with money paid cannot be cancelled until the payment is voided
    cancel = {"action": "CANCEL", "reason": "mistake"}
    action_url = f"/api/v1/purchase-orders/{po['id']}/actions"
    blocked = await client.post(action_url, json=cancel, headers=auth(super_admin))
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "po_has_payments"
    cost = (await client.get("/api/v1/finance/project-costs", headers=auth(super_admin))).json()
    assert len(cost) == 1 and cost[0]["paid"] == "100.00"
    assert cost[0]["purchase_taxable"] == po["taxable_amount"]
    assert cost[0]["purchase_orders"][0]["po_number"] == po["po_number"]
    dash = (await client.get("/api/v1/dashboard", headers=auth(super_admin))).json()["financial"]
    assert Decimal(str(dash["purchase_cost"])) == Decimal(po["grand_total"])  # includes GST
    assert Decimal(str(dash["paid_to_vendors"])) == Decimal("100.00")
    assert Decimal(str(dash["payable_to_vendors"])) == Decimal(po["grand_total"]) - 100
    voided = await client.post(
        f"{pay_url}/{ok.json()['id']}/void",
        json={"reason": "wrong entry"},
        headers=auth(super_admin),
    )
    assert voided.status_code == 200 and voided.json()["status"] == "VOID"
    assert (await client.get(pay_url, headers=auth(super_admin))).json()["paid"] == "0.00"
    cancelled = await client.post(action_url, json=cancel, headers=auth(super_admin))
    assert cancelled.status_code == 200
    assert (
        await client.get("/api/v1/finance/project-costs", headers=auth(super_admin))
    ).json() == []
