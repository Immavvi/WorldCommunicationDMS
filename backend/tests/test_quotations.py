from datetime import date

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from support_billing import billing_context, setup_railway_billing
from test_invoicing import invoice_foundation
from test_receiving import auth, login, master

from app.models.auth import AuditLog
from app.models.master_data import (
    GstRegistration,
    Organization,
    Party,
    Product,
    ProductCategory,
    RailwayDivision,
    RailwayZone,
    UnitOfMeasure,
)
from app.repositories.quotation_repository import QuotationRepository


async def quotation_foundation(client, admin, super_admin, tax_mode="INTRA_STATE"):
    data = await invoice_foundation(client, admin, super_admin, tax_mode)
    async with client._session_factory.begin() as session:  # type: ignore[attr-defined]
        category = ProductCategory(code="QTN-CAT", name="Quotation Products")
        unit = UnitOfMeasure(code="QTN-NOS", name="Quotation Numbers", symbol="Nos")
        session.add_all([category, unit])
        await session.flush()
        product = Product(
            code="QTN-PRODUCT",
            name="Managed appliance",
            description="Managed network appliance",
            category_id=category.id,
            unit_id=unit.id,
        )
        session.add(product)
        await session.flush()
        data["product_id"] = str(product.id)
    return data


def quotation_payload(data, *, tax_mode="INTRA_STATE"):
    return {
        "quotation_date": "2026-08-28",
        "validity_date": "2026-09-27",
        "customer_party_id": data["customer_id"],
        "business_scope": "NON_RAILWAY",
        "bill_to_party_address_id": data["address"]["id"],
        "ship_to_party_address_id": data["address"]["id"],
        "organization_id": str(data["organization"].id),
        "gst_registration_id": data["organization_gst"]["id"],
        "payment_term_id": data["payment"]["id"],
        "terms_version_id": data["terms"]["id"],
        "subject": "Supply of network equipment",
        "enquiry_reference": "ENQ/2026/1",
        "tax_mode": tax_mode,
        "lines": [
            {
                "description": "Commercial network appliance",
                "unit_text": "Nos",
                "hsn_code": "8517",
                "quantity": "2.5000",
                "quoted_rate": "100.00",
                "discount_percent": "10",
                "cgst_percent": "9" if tax_mode == "INTRA_STATE" else "0",
                "sgst_percent": "9" if tax_mode == "INTRA_STATE" else "0",
                "igst_percent": "18" if tax_mode == "INTER_STATE" else "0",
            },
            {
                "product_id": data["product_id"],
                "quantity": "1",
                "quoted_rate": "200.00",
                "cgst_percent": "9" if tax_mode == "INTRA_STATE" else "0",
                "sgst_percent": "9" if tax_mode == "INTRA_STATE" else "0",
                "igst_percent": "18" if tax_mode == "INTER_STATE" else "0",
            },
        ],
    }


async def quotation_action(client, token, quotation_id, action):
    return await client.post(
        f"/api/v1/quotations/{quotation_id}/actions",
        json={"action": action, "reason": f"{action} quotation test"},
        headers=auth(token),
    )


@pytest.mark.asyncio
async def test_non_railway_quotation_calculation_snapshots_workflow_and_revision(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await quotation_foundation(client, admin, super_admin)
    created = await client.post(
        "/api/v1/quotations", json=quotation_payload(data), headers=auth(admin)
    )
    assert created.status_code == 201, created.text
    quotation = created.json()
    assert quotation["quotation_number"] == "QTN-000001" and quotation["revision_number"] == 0
    assert quotation["project_id"] is None and quotation["loa_id"] is None
    assert len(quotation["lines"]) == 2
    assert quotation["subtotal"] == "450.00"
    assert quotation["discount_amount"] == "25.00"
    assert quotation["taxable_amount"] == "425.00"
    assert quotation["cgst_amount"] == "38.25" and quotation["sgst_amount"] == "38.25"
    assert quotation["grand_total"] == "502.00"
    assert "Five Hundred Two" in quotation["amount_in_words"]
    assert quotation["payment_terms_snapshot"]["code"] == data["payment"]["data"]["code"]
    assert quotation["terms_snapshot"]["content"]
    assert "vendor" not in created.text.lower() and "purchase_rate" not in created.text.lower()
    assert (await quotation_action(client, admin, quotation["id"], "SUBMIT")).status_code == 200
    assert (await quotation_action(client, admin, quotation["id"], "APPROVE")).status_code == 403
    assert (
        await quotation_action(client, super_admin, quotation["id"], "APPROVE")
    ).status_code == 200
    assert (
        await quotation_action(client, super_admin, quotation["id"], "ISSUE")
    ).status_code == 200
    immutable = await client.patch(
        f"/api/v1/quotations/{quotation['id']}", json={"subject": "Changed"}, headers=auth(admin)
    )
    assert immutable.status_code == 409
    revision_response = await client.post(
        f"/api/v1/quotations/{quotation['id']}/revisions",
        json={"reason": "Customer requested quantity change"},
        headers=auth(admin),
    )
    assert revision_response.status_code == 201, revision_response.text
    revision = revision_response.json()
    assert revision["quotation_number"] == "QTN-000001" and revision["revision_number"] == 1
    assert revision["previous_revision_id"] == quotation["id"] and revision["status"] == "DRAFT"
    history = (
        await client.get(f"/api/v1/quotations/{revision['id']}/revisions", headers=auth(admin))
    ).json()
    assert [item["revision_number"] for item in history] == [1, 0]
    assert history[0]["is_latest"] is True and history[1]["is_latest"] is False
    assert history[1]["subject"] == "Supply of network equipment"
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        actions = set(
            await session.scalars(
                select(AuditLog.action).where(AuditLog.entity_type == "quotation")
            )
        )
    assert {"assign_number", "create", "submit", "approve", "issue", "create_revision"}.issubset(
        actions
    )
    # Only the latest revision can be deleted, and no reason is needed.
    denied = await client.delete(f"/api/v1/quotations/{quotation['id']}", headers=auth(admin))
    assert denied.status_code == 403  # issued quotations need SUPER-ADMIN
    blocked = await client.delete(
        f"/api/v1/quotations/{quotation['id']}", headers=auth(super_admin)
    )
    assert blocked.status_code == 409
    removed = await client.delete(f"/api/v1/quotations/{revision['id']}", headers=auth(admin))
    assert removed.status_code == 204
    restored = await client.get(f"/api/v1/quotations/{quotation['id']}", headers=auth(admin))
    assert restored.json()["is_latest"] is True
    assert (
        await client.get(f"/api/v1/quotations/{revision['id']}", headers=auth(admin))
    ).status_code == 404
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        assert await session.scalar(
            select(AuditLog.id).where(
                AuditLog.entity_type == "quotation", AuditLog.action == "delete"
            )
        )


@pytest.mark.asyncio
async def test_interstate_quotation_tax_validation_and_number_uniqueness(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await quotation_foundation(client, admin, super_admin, "INTER_STATE")
    payload = quotation_payload(data, tax_mode="INTER_STATE")
    first = await client.post("/api/v1/quotations", json=payload, headers=auth(admin))
    second = await client.post("/api/v1/quotations", json=payload, headers=auth(admin))
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["quotation_number"] == "QTN-000001"
    assert second.json()["quotation_number"] == "QTN-000002"
    assert first.json()["cgst_amount"] == "0.00" and first.json()["igst_amount"] == "76.50"
    conflicting = quotation_payload(data, tax_mode="INTRA_STATE")
    assert (
        await client.post("/api/v1/quotations", json=conflicting, headers=auth(admin))
    ).status_code == 422


@pytest.mark.asyncio
async def test_railway_pre_contract_quotation_without_project_or_loa(client: AsyncClient):
    await setup_railway_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "RAILWAY")
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-RLY-D")
        )
    gst = await master(
        client,
        super_admin,
        "gst-registrations",
        {
            "organization_id": str(organization.id),
            "gstin": "19ABCDE1234F1Z5",
            "registered_name": "World Communication",
            "state": "West Bengal",
            "state_code": "19",
            "effective_from": "2026-04-01",
        },
    )
    created = await client.post(
        "/api/v1/quotations",
        json={
            "quotation_date": "2026-08-28",
            "customer_party_id": str(ctx.customer_party_id),
            "business_scope": "RAILWAY",
            "railway_division_id": str(ctx.railway_division_id),
            "railway_authority_id": str(ctx.railway_authority_id),
            "bill_to_railway_address_id": str(ctx.bill_to_railway_address_id),
            "ship_to_railway_address_id": str(ctx.ship_to_railway_address_id),
            "organization_id": str(organization.id),
            "gst_registration_id": gst["id"],
            "place_of_supply_state": "West Bengal",
            "place_of_supply_state_code": "19",
            "subject": "Railway tender offer",
            "custom_reference": "Our letter SNT/CCTV/12",
            "lines": [
                {
                    "description": "Railway networking equipment",
                    "model_number": "AIO-X1",
                    "hsn_code": "8471",
                    "unit_text": "Nos",
                    "quantity": "1",
                    "quoted_rate": "1000",
                    "cgst_percent": "9",
                    "sgst_percent": "9",
                }
            ],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["project_id"] is None and body["loa_id"] is None
    assert body["custom_reference"] == "Our letter SNT/CCTV/12"
    assert body["lines"][0]["model_snapshot"] == "AIO-X1"
    assert body["lines"][0]["hsn_snapshot"] == "8471"
    assert body["division_snapshot"] and body["authority_snapshot"]
    assert not any(
        value in created.text.lower()
        for value in ("vendor_snapshot", "purchase_order", "purchase_rate", "margin")
    )
    # Refresh GSTIN: nothing recorded yet, then a GSTIN is added; issued quotations stay frozen.
    url = f"/api/v1/quotations/{body['id']}/refresh-gstin"
    empty = await client.post(url, headers=auth(admin))
    assert empty.status_code == 200 and empty.json()["customer_gst_snapshot"] is None
    async with client._session_factory.begin() as session:  # type: ignore[attr-defined]
        session.add(
            GstRegistration(
                railway_division_id=ctx.railway_division_id,
                gstin="19AAAGM0289C1ZX",
                registered_name="Railway Body",
                state="West Bengal",
                state_code="19",
                effective_from=date(2017, 7, 1),
                is_default=True,
            )
        )
    refreshed = await client.post(url, headers=auth(admin))
    assert refreshed.status_code == 200, refreshed.text
    assert refreshed.json()["customer_gst_snapshot"]["gstin"] == "19AAAGM0289C1ZX"
    for action in ("SUBMIT", "APPROVE"):
        token = super_admin if action == "APPROVE" else admin
        assert (await quotation_action(client, token, body["id"], action)).status_code == 200
    assert (await client.post(url, headers=auth(admin))).status_code == 409


@pytest.mark.asyncio
async def test_customer_gstin_follows_the_state_of_the_bill_to_address(client: AsyncClient):
    """Indian Railways holds one GSTIN per state; the one for the address state is used."""
    async with client._session_factory.begin() as session:  # type: ignore[attr-defined]
        party = Party(code="RLY-GST", legal_name="Railway Body", business_scope="RAILWAY")
        session.add(party)
        await session.flush()
        for gstin, state, code, default in (
            ("10AAAGM0289C1ZY", "Bihar", "10", True),
            ("19AAAGM0289C1ZX", "West Bengal", "19", False),
        ):
            session.add(
                GstRegistration(
                    party_id=party.id,
                    gstin=gstin,
                    registered_name="Railway Body",
                    state=state,
                    state_code=code,
                    effective_from=date(2017, 7, 1),
                    is_default=default,
                )
            )
        await session.flush()
        repository = QuotationRepository(session)
        today = date(2026, 8, 28)
        assert (await repository.customer_gst(party.id, today, "19")).gstin == "19AAAGM0289C1ZX"
        assert (await repository.customer_gst(party.id, today, "10")).gstin == "10AAAGM0289C1ZY"
        # No registration for the state: ordinary customers fall back to their default GSTIN.
        assert (await repository.customer_gst(party.id, today, "27")).gstin == "10AAAGM0289C1ZY"
        # Railway documents use only the GSTIN registered against their division.
        assert await repository.customer_gst(party.id, today, "10", True, None) is None
        zone = RailwayZone(code="TZ", name="Test Zone")
        session.add(zone)
        await session.flush()
        kgp = RailwayDivision(zone_id=zone.id, code="KGP", name="Kharagpur")
        ckp = RailwayDivision(zone_id=zone.id, code="CKP", name="Chakradharpur")
        session.add_all([kgp, ckp])
        await session.flush()
        session.add(
            GstRegistration(
                railway_division_id=kgp.id,
                gstin="19AAAGM0289C1ZW",
                registered_name="Kharagpur Division",
                state="West Bengal",
                state_code="19",
                effective_from=date(2017, 7, 1),
                is_default=True,
            )
        )
        await session.flush()
        kgp_gst = await repository.customer_gst(party.id, today, "19", True, kgp.id)
        assert kgp_gst.gstin == "19AAAGM0289C1ZW"
        # Known address state with no matching GSTIN: blank, never another state's GSTIN.
        assert await repository.customer_gst(party.id, today, "20", True, kgp.id) is None
        # Unknown address state: the division's default is used.
        default_gst = await repository.customer_gst(party.id, today, None, True, kgp.id)
        assert default_gst.state_code == "19"
        # Another division of the same zone never borrows it.
        assert await repository.customer_gst(party.id, today, "20", True, ckp.id) is None


@pytest.mark.asyncio
async def test_removing_the_first_quotation_line_renumbers_the_rest(client: AsyncClient):
    """BUG-032: removing any line but the last used to crash with a 500."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await quotation_foundation(client, admin, super_admin)
    created = await client.post(
        "/api/v1/quotations", json=quotation_payload(data), headers=auth(admin)
    )
    assert created.status_code == 201, created.text
    quotation = created.json()
    first_line = quotation["lines"][0]["id"]
    removed = await client.delete(
        f"/api/v1/quotations/{quotation['id']}/lines/{first_line}", headers=auth(admin)
    )
    assert removed.status_code == 204, removed.text
    after = (await client.get(f"/api/v1/quotations/{quotation['id']}", headers=auth(admin))).json()
    assert [line["line_number"] for line in after["lines"]] == [1]
    assert first_line not in {line["id"] for line in after["lines"]}


@pytest.mark.asyncio
async def test_a_cancelled_revision_can_be_revised_again(client: AsyncClient):
    """BUG-093: cancelling a revision must not leave the quotation stuck."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await quotation_foundation(client, admin, super_admin)
    quotation = (
        await client.post("/api/v1/quotations", json=quotation_payload(data), headers=auth(admin))
    ).json()
    for action, token in (("SUBMIT", admin), ("APPROVE", super_admin), ("ISSUE", super_admin)):
        assert (await quotation_action(client, token, quotation["id"], action)).status_code == 200
    revision = (
        await client.post(
            f"/api/v1/quotations/{quotation['id']}/revisions",
            json={"reason": "change"},
            headers=auth(admin),
        )
    ).json()
    assert (
        await quotation_action(client, super_admin, revision["id"], "CANCEL")
    ).status_code == 200
    again = await client.post(
        f"/api/v1/quotations/{revision['id']}/revisions",
        json={"reason": "second try"},
        headers=auth(admin),
    )
    assert again.status_code == 201, again.text
    assert again.json()["revision_number"] == 2
