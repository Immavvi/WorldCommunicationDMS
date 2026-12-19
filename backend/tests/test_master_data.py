from decimal import Decimal
from uuid import UUID

import pytest
from httpx import AsyncClient


async def login(client: AsyncClient, email: str, password: str) -> str:
    response = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]


def authorization(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_admin_can_manage_operational_master_with_audit(client: AsyncClient) -> None:
    token = await login(client, "admin@example.com", "admin-user-password")
    response = await client.post(
        "/api/v1/master-data/parties",
        json={"code": "cust-1", "legal_name": "Railway Customer", "roles": ["CUSTOMER"]},
        headers=authorization(token),
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["data"]["code"] == "CUST-1"
    assert body["data"]["roles"] == ["CUSTOMER"]

    listed = await client.get("/api/v1/master-data/parties", headers=authorization(token))
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    deactivated = await client.patch(
        f"/api/v1/master-data/parties/{body['id']}/active?active=false",
        headers=authorization(token),
    )
    assert deactivated.status_code == 200
    assert deactivated.json()["is_active"] is False


@pytest.mark.asyncio
async def test_admin_cannot_modify_financial_masters(client: AsyncClient) -> None:
    token = await login(client, "admin@example.com", "admin-user-password")
    response = await client.post(
        "/api/v1/master-data/tax-rate-sets",
        json={
            "code": "GST18",
            "name": "GST 18%",
            "effective_from": "2026-04-01",
            "components": {"CGST": 9, "SGST": 9},
        },
        headers=authorization(token),
    )
    assert response.status_code == 403


@pytest.mark.asyncio
async def test_product_master_rejects_vendor_purchase_rate(client: AsyncClient) -> None:
    token = await login(client, "superadmin@example.com", "super-admin-password")
    response = await client.post(
        "/api/v1/master-data/products",
        json={"code": "ITEM-1", "name": "Item", "vendor_purchase_rate": "100.00"},
        headers=authorization(token),
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_only_super_admin_can_persist_single_primary_organization(
    client: AsyncClient,
) -> None:
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    admin = await login(client, "admin@example.com", "admin-user-password")
    first = await client.post(
        "/api/v1/master-data/organizations",
        json={"code": "WC", "legal_name": "World Communication"},
        headers=authorization(super_admin),
    )
    second = await client.post(
        "/api/v1/master-data/organizations",
        json={"code": "WC2", "legal_name": "World Communication Branch"},
        headers=authorization(super_admin),
    )
    assert first.status_code == 201
    assert second.status_code == 201

    denied = await client.post(
        f"/api/v1/master-data/organizations/{first.json()['id']}/set-primary",
        headers=authorization(admin),
    )
    assert denied.status_code == 403

    selected = await client.post(
        f"/api/v1/master-data/organizations/{first.json()['id']}/set-primary",
        headers=authorization(super_admin),
    )
    assert selected.status_code == 200
    assert selected.json()["data"]["is_primary"] is True

    replaced = await client.post(
        f"/api/v1/master-data/organizations/{second.json()['id']}/set-primary",
        headers=authorization(super_admin),
    )
    assert replaced.status_code == 200
    listed = await client.get(
        "/api/v1/master-data/organizations", headers=authorization(super_admin)
    )
    primaries = [item for item in listed.json()["items"] if item["data"]["is_primary"]]
    assert [item["id"] for item in primaries] == [second.json()["id"]]
    assert listed.json()["total"] == 2


@pytest.mark.asyncio
async def test_railway_master_hierarchy_crud_roles_and_validation(client: AsyncClient) -> None:
    token = await login(client, "admin@example.com", "admin-user-password")
    headers = authorization(token)
    zone = await client.post(
        "/api/v1/master-data/railway-zones",
        json={"code": "ARZ", "name": "Arbitrary Railway", "aliases": ["AR Railway"]},
        headers=headers,
    )
    assert zone.status_code == 201, zone.text
    division = await client.post(
        "/api/v1/master-data/railway-divisions",
        json={
            "code": "ARD",
            "name": "Arbitrary Division",
            "aliases": ["ARD Division"],
            "zone_id": zone.json()["id"],
        },
        headers=headers,
    )
    assert division.status_code == 201, division.text
    location = await client.post(
        "/api/v1/master-data/railway-locations",
        json={
            "code": "STORE-1",
            "name": "Signal Store",
            "division_id": division.json()["id"],
            "location_type": "store",
        },
        headers=headers,
    )
    assert location.status_code == 201, location.text
    assert location.json()["data"]["location_type"] == "STORE"
    authority = await client.post(
        "/api/v1/master-data/railway-authorities",
        json={
            "code": "AUTH-1",
            "name": "Signal Authority",
            "designation": "DSTE/ARD",
            "division_id": division.json()["id"],
            "location_id": location.json()["id"],
            "roles": ["ISSUING_AUTHORITY", "CONSIGNEE"],
            "aliases": ["DSTE ARD"],
        },
        headers=headers,
    )
    assert authority.status_code == 201, authority.text
    assert authority.json()["data"]["roles"] == ["CONSIGNEE", "ISSUING_AUTHORITY"]
    updated = await client.patch(
        f"/api/v1/master-data/railway-authorities/{authority.json()['id']}",
        json={"roles": ["EXECUTION_AUTHORITY"]},
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["data"]["roles"] == ["EXECUTION_AUTHORITY"]
    deactivated = await client.patch(
        f"/api/v1/master-data/railway-locations/{location.json()['id']}/active?active=false",
        headers=headers,
    )
    assert deactivated.status_code == 200
    assert deactivated.json()["is_active"] is False

    missing_parent = await client.post(
        "/api/v1/master-data/railway-divisions",
        json={"code": "NO-ZONE", "name": "No Zone"},
        headers=headers,
    )
    assert missing_parent.status_code == 422
    duplicate_alias = await client.post(
        "/api/v1/master-data/railway-zones",
        json={"code": "ARZ2", "name": "Second", "aliases": ["AR Railway"]},
        headers=headers,
    )
    assert duplicate_alias.status_code == 409


@pytest.mark.asyncio
async def test_railway_hierarchy_rejects_cross_division_authority_location(
    client: AsyncClient,
) -> None:
    token = await login(client, "admin@example.com", "admin-user-password")
    headers = authorization(token)
    first_zone = await client.post(
        "/api/v1/master-data/railway-zones",
        json={"code": "Z-A", "name": "Zone Alpha"},
        headers=headers,
    )
    second_zone = await client.post(
        "/api/v1/master-data/railway-zones",
        json={"code": "Z-B", "name": "Zone Beta"},
        headers=headers,
    )
    divisions = []
    for code, zone in (("D-A", first_zone), ("D-B", second_zone)):
        divisions.append(
            await client.post(
                "/api/v1/master-data/railway-divisions",
                json={"code": code, "name": code, "zone_id": zone.json()["id"]},
                headers=headers,
            )
        )
    location = await client.post(
        "/api/v1/master-data/railway-locations",
        json={
            "code": "LOC-A",
            "name": "Location Alpha",
            "division_id": divisions[0].json()["id"],
            "location_type": "OFFICE",
        },
        headers=headers,
    )
    conflict = await client.post(
        "/api/v1/master-data/railway-authorities",
        json={
            "code": "AUTH-B",
            "name": "Authority Beta",
            "division_id": divisions[1].json()["id"],
            "location_id": location.json()["id"],
            "roles": ["ISSUING_AUTHORITY"],
        },
        headers=headers,
    )
    assert conflict.status_code == 422
    assert conflict.json()["error"]["code"] == "railway_hierarchy_mismatch"


@pytest.mark.asyncio
async def test_railway_master_delete_is_restricted_and_reference_safe(
    client: AsyncClient,
) -> None:
    token = await login(client, "admin@example.com", "admin-user-password")
    headers = authorization(token)

    async def create(resource: str, payload: dict):
        response = await client.post(
            f"/api/v1/master-data/{resource}", json=payload, headers=headers
        )
        assert response.status_code == 201, response.text
        return response.json()

    unused_zone = await create("railway-zones", {"code": "DEL-Z", "name": "Deletable Railway"})
    deleted = await client.delete(
        f"/api/v1/master-data/railway-zones/{unused_zone['id']}", headers=headers
    )
    assert deleted.status_code == 204

    zone = await create("railway-zones", {"code": "USE-Z", "name": "Used Railway"})
    division = await create(
        "railway-divisions",
        {"code": "USE-D", "name": "Used Division", "zone_id": zone["id"]},
    )
    blocked_zone = await client.delete(
        f"/api/v1/master-data/railway-zones/{zone['id']}", headers=headers
    )
    assert blocked_zone.status_code == 409
    assert blocked_zone.json()["error"]["code"] == "master_record_in_use"

    unused_division = await create(
        "railway-divisions",
        {"code": "DEL-D", "name": "Deletable Division", "zone_id": zone["id"]},
    )
    assert (
        await client.delete(
            f"/api/v1/master-data/railway-divisions/{unused_division['id']}",
            headers=headers,
        )
    ).status_code == 204

    location = await create(
        "railway-locations",
        {
            "code": "USE-L",
            "name": "Used Location",
            "division_id": division["id"],
            "location_type": "STORE",
        },
    )
    blocked_division = await client.delete(
        f"/api/v1/master-data/railway-divisions/{division['id']}", headers=headers
    )
    assert blocked_division.status_code == 409

    unused_location = await create(
        "railway-locations",
        {
            "code": "DEL-L",
            "name": "Deletable Location",
            "division_id": division["id"],
            "location_type": "OFFICE",
        },
    )
    assert (
        await client.delete(
            f"/api/v1/master-data/railway-locations/{unused_location['id']}",
            headers=headers,
        )
    ).status_code == 204

    authority = await create(
        "railway-authorities",
        {
            "code": "DEL-A",
            "name": "Deletable Authority",
            "division_id": division["id"],
            "roles": ["ISSUING_AUTHORITY", "CONSIGNEE"],
        },
    )
    # AuthorityRole children are ON DELETE CASCADE and must not block their parent.
    assert (
        await client.delete(
            f"/api/v1/master-data/railway-authorities/{authority['id']}", headers=headers
        )
    ).status_code == 204

    used_authority = await create(
        "railway-authorities",
        {
            "code": "USE-A",
            "name": "Used Authority",
            "division_id": division["id"],
            "location_id": location["id"],
            "roles": ["CONSIGNEE"],
        },
    )
    await create(
        "railway-authority-addresses",
        {
            "authority_id": used_authority["id"],
            "label": "Receiving store",
            "address_line_1": "Railway store yard",
            "city": "Adra",
            "state": "West Bengal",
            "postal_code": "723121",
            "country": "India",
        },
    )
    blocked_authority = await client.delete(
        f"/api/v1/master-data/railway-authorities/{used_authority['id']}",
        headers=headers,
    )
    assert blocked_authority.status_code == 409
    assert blocked_authority.json()["error"]["code"] == "master_record_in_use"
    blocked_location = await client.delete(
        f"/api/v1/master-data/railway-locations/{location['id']}", headers=headers
    )
    assert blocked_location.status_code == 409
    assert used_authority["id"]
    spare_address = await create(
        "railway-authority-addresses",
        {
            "authority_id": used_authority["id"],
            "label": "Duplicate office",
            "address_line_1": "Same building",
            "city": "Adra",
            "state": "West Bengal",
            "postal_code": "723121",
            "country": "India",
        },
    )
    removed = await client.delete(
        f"/api/v1/master-data/railway-authority-addresses/{spare_address['id']}",
        headers=headers,
    )
    assert removed.status_code == 204

    party = await create(
        "parties", {"code": "NO-DELETE", "legal_name": "Protected Party", "roles": ["OEM"]}
    )
    denied = await client.delete(f"/api/v1/master-data/parties/{party['id']}", headers=headers)
    assert denied.status_code == 405
    assert denied.json()["error"]["code"] == "master_delete_not_allowed"


@pytest.mark.asyncio
async def test_party_with_registered_address_contact_and_gstin(client: AsyncClient) -> None:
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    party = (
        await client.post(
            "/api/v1/master-data/parties",
            json={
                "code": "ACME",
                "legal_name": "Acme Telecom Pvt Ltd",
                "pan": "ABCDE1234F",
                "email": "accounts@acme.example",
                "phone": "9000000000",
                "roles": ["VENDOR", "OEM"],
            },
            headers=authorization(admin),
        )
    ).json()
    address = await client.post(
        "/api/v1/master-data/party-addresses",
        json={
            "party_id": party["id"],
            "address_type": "REGISTERED",
            "label": "Registered Office",
            "address_line_1": "12 Park Street",
            "city": "Kolkata",
            "state": "West Bengal",
            "state_code": "19",
            "postal_code": "700016",
            "contact_name": "A. Buyer",
            "is_default": True,
        },
        headers=authorization(admin),
    )
    assert address.status_code == 201, address.text
    gst = {
        "party_id": party["id"],
        "gstin": "19ABCDE1234F1Z5",
        "registered_name": "Acme Telecom Pvt Ltd",
        "state": "West Bengal",
        "state_code": "19",
        "effective_from": "2026-12-17",
        "is_default": True,
    }
    assert (
        await client.post(
            "/api/v1/master-data/gst-registrations", json=gst, headers=authorization(admin)
        )
    ).status_code == 403
    recorded = await client.post(
        "/api/v1/master-data/gst-registrations", json=gst, headers=authorization(super_admin)
    )
    assert recorded.status_code == 201, recorded.text


@pytest.mark.asyncio
async def test_units_hsn_payment_terms_terms_sets_and_products_can_be_created(
    client: AsyncClient,
) -> None:
    headers = authorization(await login(client, "admin@example.com", "admin-user-password"))

    async def create(resource: str, payload: dict):
        response = await client.post(
            f"/api/v1/master-data/{resource}", json=payload, headers=headers
        )
        assert response.status_code == 201, response.text
        return response.json()

    unit = await create(
        "units", {"code": "MTR", "name": "Meters", "symbol": "MTR", "decimal_places": 2}
    )
    hsn = await create("hsn-codes", {"code": "8517", "description": "Telephone sets"})
    category = await create("product-categories", {"code": "CAB", "name": "Cables"})
    await create(
        "payment-terms",
        {"code": "NET30", "name": "Net 30 Days", "description": "Due in 30 days.", "due_days": 30},
    )
    terms = await create(
        "terms-condition-sets", {"code": "STD", "name": "Standard", "context": "GENERAL"}
    )
    version = await client.post(
        f"/api/v1/master-data/terms-condition-sets/{terms['id']}/versions",
        json={"content": "1. Prices exclude GST.", "effective_from": "2026-12-17"},
        headers=headers,
    )
    assert version.status_code == 201, version.text
    product = await create(
        "products",
        {
            "code": "OFC-24",
            "name": "24 core OFC",
            "description": "24 core optical fibre cable",
            "category_id": category["id"],
            "unit_id": unit["id"],
            "hsn_code_id": hsn["id"],
            "tracking_class": "QUANTITY_TRACKED",
        },
    )
    assert product["data"]["unit_id"] == unit["id"]


@pytest.mark.asyncio
async def test_gst_state_master_can_be_added_edited_and_removed(client: AsyncClient) -> None:
    token = await login(client, "admin@example.com", "admin-user-password")
    headers = authorization(token)
    bad = await client.post(
        "/api/v1/master-data/gst-states", json={"code": "1X", "name": "Nowhere"}, headers=headers
    )
    assert bad.status_code == 422
    created = await client.post(
        "/api/v1/master-data/gst-states", json={"code": "10", "name": "Bihar"}, headers=headers
    )
    assert created.status_code == 201, created.text
    state_id = created.json()["id"]
    edited = await client.patch(
        f"/api/v1/master-data/gst-states/{state_id}", json={"name": "Bihar State"}, headers=headers
    )
    assert edited.json()["data"]["name"] == "Bihar State"
    removed = await client.delete(f"/api/v1/master-data/gst-states/{state_id}", headers=headers)
    assert removed.status_code == 204
    listed = await client.get("/api/v1/master-data/gst-states", headers=headers)
    assert listed.json()["total"] == 0


@pytest.mark.asyncio
async def test_super_admin_registers_a_gstin_against_a_division(client: AsyncClient) -> None:
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    headers = authorization(super_admin)
    zone = await client.post(
        "/api/v1/master-data/railway-zones",
        json={"code": "TZ", "name": "Test Zone"},
        headers=headers,
    )
    assert zone.status_code == 201, zone.text
    division = await client.post(
        "/api/v1/master-data/railway-divisions",
        json={"code": "TD", "name": "Test Division", "zone_id": zone.json()["id"]},
        headers=headers,
    )
    assert division.status_code == 201, division.text
    payload = {
        "railway_division_id": division.json()["id"],
        "gstin": "19AAAGM0289C1ZX",
        "registered_name": "Test Zone",
        "state": "West Bengal",
        "state_code": "19",
        "effective_from": "2017-07-01",
        "is_default": True,
    }
    created = await client.post(
        "/api/v1/master-data/gst-registrations", json=payload, headers=headers
    )
    assert created.status_code == 201, created.text
    assert created.json()["data"]["railway_division_id"] == division.json()["id"]
    # One registration can cover two divisions; the same division cannot repeat it.
    second = await client.post(
        "/api/v1/master-data/railway-divisions",
        json={"code": "TD2", "name": "Second Division", "zone_id": zone.json()["id"]},
        headers=headers,
    )
    shared = await client.post(
        "/api/v1/master-data/gst-registrations",
        json={**payload, "railway_division_id": second.json()["id"]},
        headers=headers,
    )
    assert shared.status_code == 201, shared.text
    repeated = await client.post(
        "/api/v1/master-data/gst-registrations", json=payload, headers=headers
    )
    assert repeated.status_code == 409
    admin = await login(client, "admin@example.com", "admin-user-password")
    denied = await client.post(
        "/api/v1/master-data/gst-registrations",
        json={**payload, "gstin": "19AAAGM0289C1ZW"},
        headers=authorization(admin),
    )
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_identifier_formats_blank_names_and_gst_state_edits(client: AsyncClient):
    """BUG-029 / BUG-030: formats are checked on the server; states can be added beside others."""
    token = await login(client, "superadmin@example.com", "super-admin-password")
    headers = {"Authorization": f"Bearer {token}"}
    bad_pan = await client.post(
        "/api/v1/master-data/parties",
        json={"code": "PAN-BAD", "legal_name": "Bad Pan Ltd", "roles": ["CUSTOMER"], "pan": "123"},
        headers=headers,
    )
    assert bad_pan.status_code == 422
    assert bad_pan.json()["error"]["code"] == "invalid_master_values"
    blank = await client.post(
        "/api/v1/master-data/parties",
        json={"code": "BLANK", "legal_name": "   ", "roles": ["CUSTOMER"]},
        headers=headers,
    )
    assert blank.status_code == 422
    good = await client.post(
        "/api/v1/master-data/parties",
        json={
            "code": "PAN-OK",
            "legal_name": "Good Ltd",
            "roles": ["CUSTOMER"],
            "pan": "abcde1234f",
        },
        headers=headers,
    )
    assert good.status_code == 201, good.text
    assert good.json()["data"]["pan"] == "ABCDE1234F"
    first = await client.post(
        "/api/v1/master-data/gst-states",
        json={"code": "19", "name": "West Bengal"},
        headers=headers,
    )
    second = await client.post(
        "/api/v1/master-data/gst-states", json={"code": "20", "name": "Jharkhand"}, headers=headers
    )
    assert first.status_code == 201 and second.status_code == 201, second.text
    renamed = await client.patch(
        f"/api/v1/master-data/gst-states/{second.json()['id']}",
        json={"name": "Jharkhand State"},
        headers=headers,
    )
    assert renamed.status_code == 200, renamed.text


@pytest.mark.asyncio
async def test_masked_bank_number_is_never_written_back_and_contract_records_use_their_own_api(
    client: AsyncClient,
):
    """BUG-026 / BUG-027."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    organization = await client.post(
        "/api/v1/master-data/organizations",
        json={"code": "ORG-MASK", "legal_name": "Mask Org"},
        headers=authorization(admin),
    )
    bank = await client.post(
        "/api/v1/master-data/bank-accounts",
        json={
            "organization_id": organization.json()["id"],
            "account_name": "Mask Org",
            "bank_name": "Test Bank",
            "account_number": "123456783024",
            "ifsc": "HDFC0001234",
        },
        headers=authorization(super_admin),
    )
    assert bank.status_code == 201, bank.text
    assert bank.json()["data"]["account_number"] == "****3024"
    saved = await client.patch(
        f"/api/v1/master-data/bank-accounts/{bank.json()['id']}",
        json={"account_number": "****3024", "bank_name": "Renamed Bank"},
        headers=authorization(super_admin),
    )
    assert saved.status_code == 200, saved.text
    from app.models.master_data import BankAccount

    async with client._session_factory() as session:  # type: ignore[attr-defined]
        stored = await session.get(BankAccount, UUID(bank.json()["id"]))
        assert stored.account_number == "123456783024"
        assert stored.bank_name == "Renamed Bank"

    generic = await client.post(
        "/api/v1/master-data/projects",
        json={"code": "P-GEN", "name": "Generic", "business_scope": "NON_RAILWAY"},
        headers=authorization(admin),
    )
    assert generic.status_code == 405
    assert generic.json()["error"]["code"] == "use_contract_api"


@pytest.mark.asyncio
async def test_tax_rate_set_components_are_returned_and_can_be_updated(client: AsyncClient):
    """BUG-031: rates were never shown, and an update silently ignored them."""
    token = await login(client, "superadmin@example.com", "super-admin-password")
    created = await client.post(
        "/api/v1/master-data/tax-rate-sets",
        json={
            "code": "GST12",
            "name": "GST 12%",
            "effective_from": "2026-04-01",
            "components": {"CGST": 6, "SGST": 6},
        },
        headers=authorization(token),
    )
    assert created.status_code == 201, created.text
    assert created.json()["data"]["components"] == {"CGST": "6.0000", "SGST": "6.0000"}
    updated = await client.patch(
        f"/api/v1/master-data/tax-rate-sets/{created.json()['id']}",
        json={"components": {"CGST": 9, "SGST": 9}},
        headers=authorization(token),
    )
    assert updated.status_code == 200, updated.text
    listed = await client.get("/api/v1/master-data/tax-rate-sets", headers=authorization(token))
    assert listed.json()["items"][0]["data"]["components"] == {"CGST": "9.0000", "SGST": "9.0000"}


@pytest.mark.asyncio
async def test_only_one_default_address_per_type_and_no_inactive_primary(client: AsyncClient):
    """BUG-091."""
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    organization = (
        await client.post(
            "/api/v1/master-data/organizations",
            json={"code": "ORG-091", "legal_name": "Default Org"},
            headers=authorization(super_admin),
        )
    ).json()

    async def address(label):
        response = await client.post(
            "/api/v1/master-data/organization-addresses",
            json={
                "organization_id": organization["id"],
                "address_type": "BILL_TO",
                "label": label,
                "address_line_1": label,
                "city": "Kolkata",
                "state": "West Bengal",
                "postal_code": "700001",
                "is_default": True,
            },
            headers=authorization(super_admin),
        )
        assert response.status_code == 201, response.text
        return response.json()

    first = await address("First")
    await address("Second")
    listed = await client.get(
        "/api/v1/master-data/organization-addresses", headers=authorization(super_admin)
    )
    defaults = [x for x in listed.json()["items"] if x["data"]["is_default"]]
    assert len(defaults) == 1 and defaults[0]["id"] != first["id"]
    await client.patch(
        f"/api/v1/master-data/organizations/{organization['id']}/active",
        params={"active": "false"},
        headers=authorization(super_admin),
    )
    primary = await client.post(
        f"/api/v1/master-data/organizations/{organization['id']}/set-primary",
        headers=authorization(super_admin),
    )
    assert primary.status_code == 422
    assert primary.json()["error"]["code"] == "inactive_organization"


@pytest.mark.asyncio
async def test_product_catalogue_category_hsn_make_model_and_price(client: AsyncClient) -> None:
    headers = authorization(await login(client, "admin@example.com", "admin-user-password"))

    async def create(resource: str, body: dict):
        response = await client.post(f"/api/v1/master-data/{resource}", json=body, headers=headers)
        assert response.status_code == 201, response.text
        return response.json()

    hsn = await create("hsn-codes", {"code": "85176290", "description": "Switches"})
    category = await create(
        "product-categories", {"code": "SW8", "name": "8 port switch", "hsn_code_id": hsn["id"]}
    )
    assert category["data"]["hsn_code_id"] == hsn["id"]
    party = await create("parties", {"code": "TPL", "legal_name": "TP-Link", "roles": ["OEM"]})
    make = await create("oem-profiles", {"party_id": party["id"]})
    model = await create(
        "product-models",
        {
            "oem_profile_id": make["id"],
            "category_id": category["id"],
            "model_number": "TL-SG108",
            "name": "8-Port Gigabit Switch",
        },
    )
    assert model["data"]["category_id"] == category["id"]
    duplicate = await client.post(
        "/api/v1/master-data/product-models",
        json={
            "oem_profile_id": make["id"],
            "category_id": category["id"],
            "model_number": "TL-SG108",
        },
        headers=headers,
    )
    assert duplicate.status_code in {409, 422}


@pytest.mark.asyncio
async def test_model_price_history_current_future_and_duplicate_date(client: AsyncClient) -> None:
    from datetime import date, timedelta

    headers = authorization(await login(client, "admin@example.com", "admin-user-password"))
    party = (
        await client.post(
            "/api/v1/master-data/parties",
            json={"code": "DL", "legal_name": "D-Link", "roles": ["OEM"]},
            headers=headers,
        )
    ).json()
    make = (
        await client.post(
            "/api/v1/master-data/oem-profiles", json={"party_id": party["id"]}, headers=headers
        )
    ).json()
    model = (
        await client.post(
            "/api/v1/master-data/product-models",
            json={"oem_profile_id": make["id"], "model_number": "DGS-1008"},
            headers=headers,
        )
    ).json()
    url = f"/api/v1/master-data/product-models/{model['id']}/prices"
    today = date.today()

    def change(price, day, reason=None):
        return client.post(
            url,
            json={"price": price, "effective_from": str(day), "reason": reason},
            headers=headers,
        )

    assert (await change("1000.00", today - timedelta(days=30))).status_code == 201
    assert (await change("1200.00", today - timedelta(days=1), "supplier hike")).status_code == 201
    assert (await change("900.00", today + timedelta(days=10), "festival offer")).status_code == 201
    duplicate = await change("950.00", today + timedelta(days=10))
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "price_date_exists"
    assert (await change("-1", today + timedelta(days=11))).status_code == 422

    current = (
        await client.get("/api/v1/master-data/product-model-prices/current", headers=headers)
    ).json()
    assert Decimal(current[model["id"]]) == Decimal("1200.00")  # the future 900 is not in force yet
    history = (await client.get(url, headers=headers)).json()
    assert [Decimal(row["price"]) for row in history] == [
        Decimal("900.00"),
        Decimal("1200.00"),
        Decimal("1000.00"),
    ]
    assert history[1]["reason"] == "supplier hike"


@pytest.mark.asyncio
async def test_catalogue_import_preview_apply_and_reupload(client: AsyncClient) -> None:
    headers = authorization(await login(client, "admin@example.com", "admin-user-password"))
    csv_text = (
        "Make,Type,Category,Model,Description,HSN,Price\n"
        "TP-Link,Managed Switch,8-Port,SG3210,Gigabit switch,85176290,1200.50\n"
        "TP-Link,Managed Switch,8-Port,SG3210X,10G switch,,\n"
        "TP-Link,Access Point,Wi-Fi 6,EAP610,AX1800 AP,,\n"
    )
    url = "/api/v1/master-data/product-catalogue/import"

    def upload(text: str, apply: bool):
        return client.post(
            f"{url}?apply={'true' if apply else 'false'}",
            files={"file": ("cat.csv", text.encode(), "text/csv")},
            headers=headers,
        )

    template = await client.get("/api/v1/master-data/product-catalogue/template", headers=headers)
    assert template.status_code == 200 and template.content[:2] == b"PK"

    preview = await upload(csv_text, False)
    assert preview.status_code == 200, preview.text
    assert preview.json()["counts"]["create"] == 3
    makes = await client.get("/api/v1/master-data/parties", headers=headers)
    assert makes.json()["total"] == 0  # a preview writes nothing

    applied = await upload(csv_text, True)
    assert applied.status_code == 200, applied.text
    assert applied.json()["counts"]["create"] == 3
    cats = (await client.get("/api/v1/master-data/product-categories", headers=headers)).json()
    names = {item["data"]["name"] for item in cats["items"]}
    assert names == {"Managed Switch – 8-Port", "Access Point – Wi-Fi 6"}
    assert any(item["data"]["hsn_code_id"] for item in cats["items"])
    prices = await client.get("/api/v1/master-data/product-model-prices/current", headers=headers)
    assert list(prices.json().values()) == ["1200.50"] or "1200.5" in str(prices.json())

    again = await upload(csv_text, True)
    assert again.json()["counts"] == {"create": 0, "exists": 3, "update": 0, "error": 0}
    models = (await client.get("/api/v1/master-data/product-models", headers=headers)).json()
    assert models["total"] == 3


@pytest.mark.asyncio
async def test_catalogue_import_refuses_bad_rows_and_files(client: AsyncClient) -> None:
    headers = authorization(await login(client, "admin@example.com", "admin-user-password"))
    url = "/api/v1/master-data/product-catalogue/import?apply=true"
    bad = "Make,Type,Category,Model,Price\nTP-Link,Switch,8-Port,SG1,abc\n,Switch,,SG2,\n"
    response = await client.post(
        url, files={"file": ("c.csv", bad.encode(), "text/csv")}, headers=headers
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "catalogue_import_has_errors"
    models = (await client.get("/api/v1/master-data/product-models", headers=headers)).json()
    assert models["total"] == 0
    wrong = await client.post(
        url, files={"file": ("c.pdf", b"%PDF", "application/pdf")}, headers=headers
    )
    assert wrong.json()["error"]["code"] == "catalogue_file_type"
    nocols = await client.post(
        url, files={"file": ("c.csv", b"A,B\n1,2\n", "text/csv")}, headers=headers
    )
    assert nocols.json()["error"]["code"] == "catalogue_columns_missing"
