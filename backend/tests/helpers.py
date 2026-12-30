from httpx import AsyncClient


async def login(client, email, password):
    response = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    return response.json()["access_token"]


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def master(client, token, resource, data):
    response = await client.post(f"/api/v1/master-data/{resource}", json=data, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


async def issued_po(
    client: AsyncClient, admin: str, super_admin: str, quantity="100", issue=True
):
    customer = await master(
        client,
        admin,
        "parties",
        {"code": "GRN-CUST", "legal_name": "Customer", "roles": ["CUSTOMER"]},
    )
    vendor = await master(
        client,
        admin,
        "parties",
        {"code": "GRN-VEND", "legal_name": "Receipt Vendor", "roles": ["VENDOR"]},
    )
    unit = await master(
        client,
        admin,
        "units",
        {"code": "GRN-NOS", "name": "GRN Numbers", "symbol": "Nos", "decimal_places": 4},
    )
    category = await master(
        client, admin, "product-categories", {"code": "GRN-EQP", "name": "GRN Equipment"}
    )
    product = await master(
        client,
        admin,
        "products",
        {
            "code": "GRN-SWITCH",
            "name": "GRN Switch",
            "description": "Serialized-ready equipment",
            "business_scope": "BOTH",
            "category_id": category["id"],
            "unit_id": unit["id"],
            "tracking_class": "SERIALIZED",
        },
    )
    organization = await master(
        client, admin, "organizations", {"code": "GRN-WC", "legal_name": "World Communication"}
    )
    billing = await master(
        client,
        admin,
        "organization-addresses",
        {
            "organization_id": organization["id"],
            "address_type": "BILL_TO",
            "label": "Bill",
            "address_line_1": "Billing",
            "city": "Kolkata",
            "state": "West Bengal",
            "postal_code": "700001",
        },
    )
    shipping = await master(
        client,
        admin,
        "organization-addresses",
        {
            "organization_id": organization["id"],
            "address_type": "SHIP_TO",
            "label": "Store",
            "address_line_1": "Store",
            "city": "Kolkata",
            "state": "West Bengal",
            "postal_code": "700002",
        },
    )
    project = (
        await client.post(
            "/api/v1/projects",
            json={
                "code": "GRN-PROJ",
                "name": "Receiving Project",
                "customer_party_id": customer["id"],
                "business_scope": "NON_RAILWAY",
            },
            headers=auth(admin),
        )
    ).json()
    po_response = await client.post(
        "/api/v1/purchase-orders",
        json={
            "po_date": "2026-08-24",
            "vendor_party_id": vendor["id"],
            "project_id": project["id"],
            "organization_id": organization["id"],
            "billing_organization_address_id": billing["id"],
            "ship_to_organization_address_id": shipping["id"],
            "tax_mode": "INTRA_STATE",
            "lines": [
                {
                    "description": "Serialized-ready equipment",
                    "product_id": product["id"],
                    "unit_id": unit["id"],
                    "ordered_quantity": quantity,
                    "unit_rate": "10",
                    "cgst_percent": "9",
                    "sgst_percent": "9",
                }
            ],
        },
        headers=auth(admin),
    )
    assert po_response.status_code == 201, po_response.text
    po = po_response.json()
    await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "SUBMIT", "reason": "Ready"},
        headers=auth(admin),
    )
    await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "APPROVE", "reason": "Approved"},
        headers=auth(super_admin),
    )
    if not issue:
        return (
            await client.get(f"/api/v1/purchase-orders/{po['id']}", headers=auth(admin))
        ).json()
    issued = await client.post(
        f"/api/v1/purchase-orders/{po['id']}/actions",
        json={"action": "ISSUE", "reason": "Issued"},
        headers=auth(super_admin),
    )
    return issued.json()
