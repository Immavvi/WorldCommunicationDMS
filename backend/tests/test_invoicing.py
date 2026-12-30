import pytest
from helpers import auth, login, master
from httpx import AsyncClient
from sqlalchemy import select
from support_billing import (
    billing_context,
    billing_foundation,
    setup_railway_billing,
    setup_variation_billing,
)

from app.models.auth import AuditLog
from app.models.master_data import (
    BankAccount,
    Organization,
    Party,
    Project,
    RailwayAuthority,
    RailwayDivision,
)


async def invoice_foundation(client, admin, super_admin, tax_mode="INTRA_STATE"):
    data = await billing_foundation(client, admin, super_admin)
    await client.patch(
        f"/api/v1/master-data/party-addresses/{data['address']['id']}",
        json={"state_code": "19" if tax_mode == "INTRA_STATE" else "20"},
        headers=auth(admin),
    )
    organization_gst = await master(
        client,
        super_admin,
        "gst-registrations",
        {
            "organization_id": str(data["organization"].id),
            "gstin": "19ABCDE1234F1Z5",
            "registered_name": "World Communication",
            "state": "West Bengal",
            "state_code": "19",
            "effective_from": "2026-04-01",
            "is_default": True,
        },
    )
    customer_gst = await master(
        client,
        super_admin,
        "gst-registrations",
        {
            "party_id": data["customer_id"],
            "gstin": "19ABCDE1234F2Z4",
            "registered_name": "Customer",
            "state": "West Bengal",
            "state_code": "19",
            "effective_from": "2026-04-01",
            "is_default": True,
        },
    )
    data.update(
        {
            "organization_gst": organization_gst,
            "customer_gst": customer_gst,
            "tax_mode": tax_mode,
        }
    )
    return data


def line_payload(data, quantity="4"):
    inter = data.get("tax_mode") == "INTER_STATE"
    return {
        "supply_challan_line_id": data["challan"]["lines"][0]["id"],
        "invoiced_quantity": quantity,
        "sales_rate": "100",
        "discount_percent": "10",
        "cgst_percent": "0" if inter else "9",
        "sgst_percent": "0" if inter else "9",
        "igst_percent": "18" if inter else "0",
    }


def invoice_payload(data, quantity="4", tax_mode=None):
    payload = {
        "invoice_date": "2026-08-27",
        "project_id": str(data["project"].id),
        "loa_id": data["challan"]["loa_id"],
        "customer_party_id": data["customer_id"],
        "business_scope": "NON_RAILWAY",
        "bill_to_party_address_id": data["address"]["id"],
        "ship_to_party_address_id": data["address"]["id"],
        "organization_id": str(data["organization"].id),
        "gst_registration_id": data["organization_gst"]["id"],
        "bank_account_id": data["bank"]["id"],
        "payment_term_id": data["payment"]["id"],
        "terms_version_id": data["terms"]["id"],
        "lines": [
            line_payload(data, quantity)
        ],
    }
    if tax_mode:
        payload["tax_mode"] = tax_mode
    return payload


async def action(client, token, invoice_id, name):
    return await client.post(
        f"/api/v1/tax-invoices/{invoice_id}/actions",
        json={"action": name, "reason": f"{name} invoice test"},
        headers=auth(token),
    )


@pytest.mark.asyncio
async def test_invoice_snapshots_auto_tax_due_date_workflow_and_traceability(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    created = await client.post(
        "/api/v1/tax-invoices", json=invoice_payload(data), headers=auth(admin)
    )
    assert created.status_code == 201, created.text
    invoice = created.json()
    assert invoice["invoice_number"] == "INV-000001"
    assert invoice["tax_mode"] == "INTRA_STATE"
    assert invoice["place_of_supply_state_code"] == "19"
    assert invoice["due_date"] == "2026-09-26"
    assert invoice["taxable_amount"] == "360.00"
    assert invoice["cgst_amount"] == "32.40" and invoice["sgst_amount"] == "32.40"
    assert invoice["grand_total"] == "425.00"
    assert (
        invoice["amount_in_words"] == "Indian Rupees Four Hundred Twenty Five Only"
    )
    line = invoice["lines"][0]
    assert line["supply_challan_line_id"] == data["challan"]["lines"][0]["id"]
    assert invoice["organization_gst_snapshot"]["gstin"] == "19ABCDE1234F1Z5"
    assert invoice["customer_gst_snapshot"]["gstin"] == "19ABCDE1234F2Z4"
    assert "vendor_snapshot" not in created.text.lower()
    await client.patch(
        f"/api/v1/master-data/gst-registrations/{data['organization_gst']['id']}",
        json={"registered_name": "World Communication Updated"},
        headers=auth(super_admin),
    )
    historical = await client.get(f"/api/v1/tax-invoices/{invoice['id']}", headers=auth(admin))
    assert (
        historical.json()["organization_gst_snapshot"]["registered_name"] == "World Communication"
    )
    edited = await client.put(
        f"/api/v1/tax-invoices/{invoice['id']}/lines/{line['id']}",
        json=line_payload(data, "4"),
        headers=auth(admin),
    )
    assert edited.status_code == 200
    position = (
        await client.get(
            "/api/v1/invoiceable-position",
            params={"project_id": str(data["project"].id)},
            headers=auth(admin),
        )
    ).json()[0]
    assert position["remaining_invoiceable_quantity"] == "10.0000"
    await action(client, admin, invoice["id"], "SUBMIT")
    assert (await action(client, admin, invoice["id"], "APPROVE")).status_code == 403
    assert (await action(client, super_admin, invoice["id"], "APPROVE")).status_code == 200
    assert (await action(client, super_admin, invoice["id"], "ISSUE")).status_code == 200
    position = (
        await client.get(
            "/api/v1/invoiceable-position",
            params={"project_id": str(data["project"].id)},
            headers=auth(admin),
        )
    ).json()[0]
    assert position["previously_invoiced_quantity"] == "4.0000"
    assert position["remaining_invoiceable_quantity"] == "6.0000"
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        actions = set(
            await session.scalars(
                select(AuditLog.action).where(AuditLog.entity_type == "tax_invoice")
            )
        )
    assert {"assign_number", "create", "submit", "approve", "issue"}.issubset(actions)


@pytest.mark.asyncio
async def test_interstate_explicit_validation_overinvoice_and_cancel_release(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin, "INTER_STATE")
    conflicting = await client.post(
        "/api/v1/tax-invoices", json=invoice_payload(data, "6", "INTRA_STATE"), headers=auth(admin)
    )
    assert conflicting.status_code == 422
    first = (
        await client.post(
            "/api/v1/tax-invoices",
            json=invoice_payload(data, "6", "INTER_STATE"),
            headers=auth(admin),
        )
    ).json()
    assert first["tax_mode"] == "INTER_STATE" and first["igst_amount"] == "97.20"
    await action(client, admin, first["id"], "SUBMIT")
    await action(client, super_admin, first["id"], "APPROVE")
    second = (
        await client.post(
            "/api/v1/tax-invoices",
            json=invoice_payload(data, "5", "INTER_STATE"),
            headers=auth(admin),
        )
    ).json()
    await action(client, admin, second["id"], "SUBMIT")
    assert (await action(client, super_admin, second["id"], "APPROVE")).status_code == 422
    assert (await action(client, super_admin, first["id"], "CANCEL")).status_code == 200
    assert (await action(client, super_admin, second["id"], "APPROVE")).status_code == 200


@pytest.mark.asyncio
async def test_railway_invoice_preserves_contract_and_confidentiality(client: AsyncClient):
    await setup_railway_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "RAILWAY")
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-RLY-D")
        )
        bank = await session.scalar(
            select(BankAccount).where(BankAccount.organization_id == organization.id)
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
        "/api/v1/tax-invoices",
        json={
            "invoice_date": "2026-08-28",
            "project_id": str(ctx.project_id),
            "loa_id": str(ctx.loa_id),
            "customer_party_id": str(ctx.customer_party_id),
            "business_scope": "RAILWAY",
            "railway_division_id": str(ctx.railway_division_id),
            "railway_authority_id": str(ctx.railway_authority_id),
            "bill_to_railway_address_id": str(ctx.bill_to_railway_address_id),
            "ship_to_railway_address_id": str(ctx.ship_to_railway_address_id),
            "organization_id": str(organization.id),
            "gst_registration_id": gst["id"],
            "bank_account_id": str(bank.id),
            "place_of_supply_state": "West Bengal",
            "place_of_supply_state_code": "19",
            "lines": [
                {
                    "supply_challan_line_id": str(ctx.lines[0].id),
                    "invoiced_quantity": "1",
                    "cgst_percent": "9",
                    "sgst_percent": "9",
                }
            ],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    line = created.json()["lines"][0]
    assert line["loa_item_id"] is not None and line["sales_rate"] == "999.99"
    assert not any(
        value in created.text.lower()
        for value in ("vendor_snapshot", "unit_rate", "purchase_order", "margin")
    )
    assert (await client.get("/api/v1/tax-invoices", headers={})).status_code == 401


@pytest.mark.asyncio
async def test_variation_origin_invoice_traceability(client: AsyncClient):
    await setup_variation_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "NON_RAILWAY")
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-P5")
        )
        bank = await session.scalar(
            select(BankAccount).where(BankAccount.organization_id == organization.id)
        )
    await client.patch(
        f"/api/v1/master-data/party-addresses/{ctx.ship_to_party_address_id}",
        json={"state_code": "20"},
        headers=auth(admin),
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
        "/api/v1/tax-invoices",
        json={
            "invoice_date": "2026-08-28",
            "project_id": str(ctx.project_id),
            "loa_id": str(ctx.loa_id),
            "customer_party_id": str(ctx.customer_party_id),
            "business_scope": "NON_RAILWAY",
            "bill_to_party_address_id": str(ctx.bill_to_party_address_id),
            "ship_to_party_address_id": str(ctx.ship_to_party_address_id),
            "organization_id": str(organization.id),
            "gst_registration_id": gst["id"],
            "bank_account_id": str(bank.id),
            "lines": [
                {
                    "supply_challan_line_id": str(ctx.lines[0].id),
                    "invoiced_quantity": "1",
                    "igst_percent": "18",
                }
            ],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    line = created.json()["lines"][0]
    assert line["variation_line_id"] is not None
    assert line["sales_rate"] == "50.00"


@pytest.mark.asyncio
async def test_railway_invoice_from_loa_with_manual_lines(client: AsyncClient):
    await setup_railway_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "RAILWAY")
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-RLY-D")
        )
    await master(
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
    hsn = await master(
        client, super_admin, "hsn-codes", {"code": "995421", "description": "Works contract"}
    )
    loa = await client.patch(
        f"/api/v1/loas/{ctx.loa_id}",
        json={"agreement_number": "SER/CKP/S&T/2023/0016", "description": "Supply of CCTV works"},
        headers=auth(admin),
    )
    assert loa.status_code == 200, loa.text

    def payload(code="995421", state_code="19"):
        return {
            "invoice_date": "2026-08-28",
            "loa_id": str(ctx.loa_id),
            "bill_to_railway_address_id": str(ctx.bill_to_railway_address_id),
            "ship_to_railway_address_id": str(ctx.ship_to_railway_address_id),
            "place_of_supply_state": "West Bengal",
            "place_of_supply_state_code": state_code,
            "lines": [{"hsn_code": code, "quantity": "2", "rate": "1000.50", "gst_percent": "18"}],
        }

    assert (
        await client.post("/api/v1/tax-invoices/railway", json=payload("000"), headers=auth(admin))
    ).status_code == 422
    created = await client.post("/api/v1/tax-invoices/railway", json=payload(), headers=auth(admin))
    assert created.status_code == 201, created.text
    invoice = created.json()
    line = invoice["lines"][0]
    assert invoice["agreement_number_snapshot"] == "SER/CKP/S&T/2023/0016"
    assert line["description_snapshot"] == "Supply of CCTV works"
    assert line["hsn_snapshot"] == "995421" and line["supply_challan_line_id"] is None
    assert invoice["tax_mode"] == "INTRA_STATE"
    assert invoice["taxable_amount"] == "2001.00"
    assert invoice["cgst_amount"] == "180.09" and invoice["sgst_amount"] == "180.09"
    assert invoice["ship_to_snapshot"]["consignee"]["name"]
    edited = await client.put(
        f"/api/v1/tax-invoices/{invoice['id']}/railway-lines/{line['id']}",
        json={"hsn_code": hsn["data"]["code"], "quantity": "3", "rate": "1000"},
        headers=auth(admin),
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["taxable_amount"] == "3000.00"
    custom = await client.put(
        f"/api/v1/tax-invoices/{invoice['id']}/railway-lines/{line['id']}",
        json={
            "description": "Custom wording",
            "hsn_code": "995421",
            "quantity": "3",
            "rate": "1000",
        },
        headers=auth(admin),
    )
    assert custom.json()["lines"][0]["description_snapshot"] == "Custom wording"
    again = await client.put(
        f"/api/v1/tax-invoices/{invoice['id']}/railway-lines/{line['id']}",
        json={"hsn_code": "995421", "quantity": "4", "rate": "1000"},
        headers=auth(admin),
    )
    # BUG-106: an edit that omits the description keeps the custom one
    assert again.json()["lines"][0]["description_snapshot"] == "Custom wording"
    assert (await action(client, admin, invoice["id"], "SUBMIT")).status_code == 200
    assert (await action(client, super_admin, invoice["id"], "APPROVE")).status_code == 200
    pdf = await client.get(
        f"/api/v1/documents/tax-invoice/{invoice['id']}/pdf", headers=auth(admin)
    )
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    # No ship-to given: the invoice is shipped to the address it is billed to.
    body = payload()
    body.pop("ship_to_railway_address_id")
    body["lines"] = [{"hsn_code": "995421", "quantity": "1", "rate": "100", "gst_percent": "18"}]
    plain = await client.post("/api/v1/tax-invoices/railway", json=body, headers=auth(admin))
    assert plain.status_code == 201, plain.text
    bill, ship = plain.json()["bill_to_snapshot"], plain.json()["ship_to_snapshot"]
    assert ship["address_line_1"] == bill["address_line_1"]
    # The printed Railway invoice has no SHIP TO block, only BILL TO.
    excel = await client.get(
        f"/api/v1/documents/tax-invoice/{plain.json()['id']}/excel", headers=auth(admin)
    )
    assert excel.status_code == 200
    import io

    from openpyxl import load_workbook

    sheet = load_workbook(io.BytesIO(excel.content)).active
    cells = [str(c.value) for row in sheet.iter_rows() for c in row if c.value]
    assert any(c.startswith("BILL TO") for c in cells)
    assert any("CONTACT PERSON:" in c and "EMAIL:" in c and "PHONE:" in c for c in cells)
    assert not any("BUYER DETAILS" in c for c in cells)
    assert not any("Model / Part No." in c for c in cells)
    assert not any("SHIP TO" in c for c in cells)


@pytest.mark.asyncio
async def test_loa_bill_to_and_consignee_must_belong_to_the_loa_division(client: AsyncClient):
    await setup_railway_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "RAILWAY")
        authority_id = ctx.railway_authority_id
        other = RailwayDivision(
            zone_id=(await session.scalar(select(RailwayDivision))).zone_id,
            code="OTHERDIV",
            name="Other Division",
        )
        session.add(other)
        await session.flush()
        stranger = RailwayAuthority(division_id=other.id, code="SRDSTEOTH", name="Sr.DSTE/Other")
        session.add(stranger)
        await session.commit()
        stranger_id = stranger.id
    url = f"/api/v1/loas/{ctx.loa_id}"
    ok = await client.patch(
        url,
        json={
            "bill_to_authority_id": str(authority_id),
            "consignee_authority_id": str(authority_id),
        },
        headers=auth(admin),
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["bill_to_authority_id"] == str(authority_id)
    bad = await client.patch(
        url, json={"bill_to_authority_id": str(stranger_id)}, headers=auth(admin)
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "authority_division_mismatch"


@pytest.mark.asyncio
async def test_railway_invoice_bills_the_railway_customer_when_project_has_none(
    client: AsyncClient,
):
    await setup_railway_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "RAILWAY")
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-RLY-D")
        )
        project = await session.get(Project, ctx.project_id)
        (await session.get(Party, ctx.customer_party_id)).business_scope = "RAILWAY"
        project.customer_party_id = None  # as for a project created from an uploaded LOA
        await session.commit()
    await master(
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
    await master(client, super_admin, "hsn-codes", {"code": "995421", "description": "Works"})
    created = await client.post(
        "/api/v1/tax-invoices/railway",
        json={
            "invoice_date": "2026-08-28",
            "loa_id": str(ctx.loa_id),
            "bill_to_railway_address_id": str(ctx.bill_to_railway_address_id),
            "ship_to_railway_address_id": str(ctx.ship_to_railway_address_id),
            "place_of_supply_state": "West Bengal",
            "place_of_supply_state_code": "19",
            "lines": [
                {"description": "Work", "hsn_code": "995421", "quantity": "1", "rate": "100"}
            ],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    assert created.json()["customer_party_id"] == str(ctx.customer_party_id)


async def challan_action_as(client, token, challan_id, name):
    return await client.post(
        f"/api/v1/supply-challans/{challan_id}/actions",
        json={"action": name, "reason": f"{name} cancel guard test"},
        headers=auth(token),
    )


@pytest.mark.asyncio
async def test_challan_cannot_be_cancelled_while_an_invoice_bills_it(
    client: AsyncClient,
):
    """BUG-003 / BUG-004: cancelling the challan must not free billed goods."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    invoice = (
        await client.post(
            "/api/v1/tax-invoices", json=invoice_payload(data, "4"), headers=auth(admin)
        )
    ).json()
    blocked_challan = await challan_action_as(
        client, super_admin, data["challan"]["id"], "CANCEL"
    )
    assert blocked_challan.status_code == 409
    assert blocked_challan.json()["error"]["code"] == "challan_has_billing"
    # Once the invoice is cancelled the challan may be cancelled.
    assert (await action(client, super_admin, invoice["id"], "CANCEL")).status_code == 200
    freed = await challan_action_as(client, super_admin, data["challan"]["id"], "CANCEL")
    assert freed.status_code == 200, freed.text


@pytest.mark.asyncio
async def test_railway_invoice_cannot_exceed_loa_value_or_bill_a_closed_loa(client: AsyncClient):
    """BUG-005: the LOA's approved value is a hard ceiling for billing."""
    await setup_railway_billing(client)
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        ctx = await billing_context(session, "RAILWAY")
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-RLY-D")
        )
    await master(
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
    await master(
        client, super_admin, "hsn-codes", {"code": "995421", "description": "Works contract"}
    )

    await client.patch(
        f"/api/v1/loas/{ctx.loa_id}", json={"description": "Supply of works"}, headers=auth(admin)
    )

    def payload(quantity):
        return {
            "invoice_date": "2026-08-28",
            "loa_id": str(ctx.loa_id),
            "bill_to_railway_address_id": str(ctx.bill_to_railway_address_id),
            "ship_to_railway_address_id": str(ctx.ship_to_railway_address_id),
            "place_of_supply_state": "West Bengal",
            "place_of_supply_state_code": "19",
            "lines": [{"hsn_code": "995421", "quantity": quantity, "rate": "1000"}],
        }

    over = await client.post(
        "/api/v1/tax-invoices/railway", json=payload("999999"), headers=auth(admin)
    )
    assert over.status_code == 422
    assert over.json()["error"]["code"] == "loa_value_exceeded"
    ok = await client.post("/api/v1/tax-invoices/railway", json=payload("1"), headers=auth(admin))
    assert ok.status_code == 201, ok.text
    await action(client, admin, ok.json()["id"], "SUBMIT")
    assert (await action(client, super_admin, ok.json()["id"], "APPROVE")).status_code == 200
    reconciliation = await client.get(
        f"/api/v1/reports/loas/{ctx.loa_id}/reconciliation", headers=auth(super_admin)
    )
    assert reconciliation.status_code == 200, reconciliation.text
    assert any(r["item_number"] == "RAILWAY INVOICES" for r in reconciliation.json())
    closed = await client.patch(
        f"/api/v1/loas/{ctx.loa_id}", json={"status": "CLOSED"}, headers=auth(admin)
    )
    assert closed.status_code == 200, closed.text
    refused = await client.post(
        "/api/v1/tax-invoices/railway", json=payload("1"), headers=auth(admin)
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "loa_not_open"


@pytest.mark.asyncio
async def test_invoice_header_keeps_the_company_address_in_its_snapshot(client: AsyncClient):
    """BUG-009: the company address must be captured, so documents print it and keep it."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    invoice = (
        await client.post(
            "/api/v1/tax-invoices", json=invoice_payload(data, "4"), headers=auth(admin)
        )
    ).json()
    assert invoice["organization_snapshot"]["address"]
    pdf = await client.get(
        f"/api/v1/documents/tax-invoice/{invoice['id']}/pdf", headers=auth(admin)
    )
    assert pdf.status_code == 200


@pytest.mark.asyncio
async def test_exports_carry_a_status_mark_unless_the_invoice_is_issued(client: AsyncClient):
    """BUG-007: cancelled / unapproved copies must not look like valid issued invoices."""
    from io import BytesIO

    from openpyxl import load_workbook

    from app.document_engine.formatting import status_mark

    assert status_mark("ISSUED") is None
    assert status_mark("CANCELLED") == "CANCELLED"
    assert status_mark("SUBMITTED") == "NOT APPROVED"
    assert status_mark("APPROVED") == "NOT YET ISSUED"
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    invoice = (
        await client.post(
            "/api/v1/tax-invoices", json=invoice_payload(data, "4"), headers=auth(admin)
        )
    ).json()

    async def banner():
        response = await client.get(
            f"/api/v1/documents/tax-invoice/{invoice['id']}/excel", headers=auth(admin)
        )
        assert response.status_code == 200
        return load_workbook(BytesIO(response.content)).active.cell(6, 1).value

    await action(client, admin, invoice["id"], "SUBMIT")
    assert (await banner()).startswith("NOT APPROVED")
    await action(client, super_admin, invoice["id"], "APPROVE")
    assert (await banner()).startswith("NOT YET ISSUED")
    await action(client, super_admin, invoice["id"], "ISSUE")
    assert not str(await banner() or "").endswith("NOT AN OFFICIAL ISSUED DOCUMENT")
    await action(client, super_admin, invoice["id"], "CANCEL")
    assert (await banner()).startswith("CANCELLED")
    pdf = await client.get(
        f"/api/v1/documents/tax-invoice/{invoice['id']}/pdf", headers=auth(admin)
    )
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


@pytest.mark.asyncio
async def test_printed_line_amount_is_before_tax_and_gst_rate_is_shown(client: AsyncClient):
    """BUG-008: line Amount must add up to the Subtotal, with the GST rate printed."""
    from io import BytesIO

    from openpyxl import load_workbook

    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    invoice = (
        await client.post(
            "/api/v1/tax-invoices", json=invoice_payload(data, "4"), headers=auth(admin)
        )
    ).json()
    response = await client.get(
        f"/api/v1/documents/tax-invoice/{invoice['id']}/excel", headers=auth(admin)
    )
    sheet = load_workbook(BytesIO(response.content)).active
    cells = [cell.value for row in sheet.iter_rows() for cell in row if cell.value is not None]
    assert float(invoice["taxable_amount"]) in cells
    assert any(isinstance(value, str) and "GST: " in value for value in cells)


@pytest.mark.asyncio
async def test_invoice_line_gst_split_must_be_equal_and_proforma_is_gone(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    unequal = invoice_payload(data, "1")
    unequal["lines"][0]["sgst_percent"] = "5"
    refused = await client.post("/api/v1/tax-invoices", json=unequal, headers=auth(admin))
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "unequal_gst_split"
    # general invoices bill dispatched challan lines directly; there is no proforma step
    assert (await client.get("/api/v1/proforma-invoices", headers=auth(admin))).status_code == 404
    assert (await client.get("/api/v1/billable-position", headers=auth(admin))).status_code == 404


@pytest.mark.asyncio
async def test_only_a_cancelled_invoice_can_be_deleted_and_it_moves_to_the_deleted_list(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    invoice = (
        await client.post("/api/v1/tax-invoices", json=invoice_payload(data), headers=auth(admin))
    ).json()
    url = f"/api/v1/tax-invoices/{invoice['id']}/delete"
    body = {"reason": "Raised by mistake", "confirm_invoice_number": invoice["invoice_number"]}

    # Not cancelled yet: refused.
    assert (await client.post(url, json=body, headers=auth(super_admin))).status_code == 409
    await action(client, admin, invoice["id"], "SUBMIT")
    await action(client, super_admin, invoice["id"], "CANCEL")
    # Only SUPER-ADMIN, and the number must be typed correctly.
    assert (await client.post(url, json=body, headers=auth(admin))).status_code == 403
    wrong = {**body, "confirm_invoice_number": "WRONG"}
    assert (await client.post(url, json=wrong, headers=auth(super_admin))).status_code == 422

    deleted = await client.post(url, json=body, headers=auth(super_admin))
    assert deleted.status_code == 200
    assert deleted.json()["deleted_at"] and deleted.json()["delete_reason"] == "Raised by mistake"
    assert (await client.post(url, json=body, headers=auth(super_admin))).status_code == 409

    live = await client.get("/api/v1/tax-invoices", headers=auth(super_admin))
    assert invoice["id"] not in [row["id"] for row in live.json()]
    gone = await client.get("/api/v1/tax-invoices?deleted=true", headers=auth(super_admin))
    assert [row["id"] for row in gone.json()] == [invoice["id"]]


@pytest.mark.asyncio
async def test_invoice_uses_the_company_gst_and_bank_when_none_is_chosen(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    payload = invoice_payload(data)
    for key in ("organization_id", "gst_registration_id", "bank_account_id"):
        payload.pop(key)
    created = await client.post("/api/v1/tax-invoices", json=payload, headers=auth(admin))
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["organization_snapshot"] and body["organization_gst_snapshot"]["gstin"]
    assert body["bank_snapshot"]


@pytest.mark.asyncio
async def test_general_customer_invoice_needs_no_project_or_loa(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    data = await invoice_foundation(client, admin, super_admin)
    await master(client, super_admin, "hsn-codes", {"code": "995421", "description": "Works"})
    payload = {
        "invoice_date": "2026-08-27",
        "customer_party_id": data["customer_id"],
        "bill_to_party_address_id": data["address"]["id"],
        "lines": [
            {
                "description": "CCTV camera",
                "hsn_code": "995421",
                "unit": "Nos",
                "quantity": "3",
                "rate": "1000.00",
                "gst_percent": "18",
            }
        ],
    }
    created = await client.post("/api/v1/tax-invoices/general", json=payload, headers=auth(admin))
    assert created.status_code == 201, created.text
    invoice = created.json()
    assert invoice["project_id"] is None and invoice["loa_id"] is None
    assert invoice["business_scope"] == "NON_RAILWAY"
    assert invoice["taxable_amount"] == "3000.00" and invoice["grand_total"] == "3540.00"
    assert invoice["organization_gst_snapshot"]["gstin"] and invoice["bank_snapshot"]
    # It goes through the same workflow and shows in the register.
    assert (await action(client, admin, invoice["id"], "SUBMIT")).status_code == 200
    listed = await client.get("/api/v1/tax-invoices", headers=auth(admin))
    assert invoice["id"] in [row["id"] for row in listed.json()]
    # Its printed PDF and Excel still render without a project or LOA.
    for kind in ("pdf", "excel"):
        document = await client.get(
            f"/api/v1/documents/tax-invoice/{invoice['id']}/{kind}", headers=auth(admin)
        )
        assert document.status_code == 200, document.text

