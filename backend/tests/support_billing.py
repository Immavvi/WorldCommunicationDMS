from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import selectinload
from test_dispatch import action as challan_action
from test_dispatch import payload as challan_payload
from test_dispatch import (
    test_railway_original_contract_dispatch_uses_safe_snapshots as setup_railway_dispatch,
)
from test_dispatch import (
    test_variation_origin_contract_item_dispatch as setup_variation_dispatch,
)
from test_dispatch import (
    verified_material,
)
from test_receiving import auth, login, master

from app.models.dispatch import SupplyChallan
from app.models.master_data import Organization, Project


async def billing_foundation(client, admin, super_admin):
    po, grn, customer_id, dispatch_from_id, address = await verified_material(
        client, admin, super_admin, "10"
    )
    challan = (
        await client.post(
            "/api/v1/supply-challans",
            json=challan_payload(po, grn, customer_id, dispatch_from_id, address, "10"),
            headers=auth(admin),
        )
    ).json()
    await challan_action(client, admin, challan["id"], "READY")
    await challan_action(client, admin, challan["id"], "DISPATCH")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        project = await session.get(Project, UUID(po["project_id"]))
        organization = await session.scalar(select(Organization))
    bank = await master(
        client,
        super_admin,
        "bank-accounts",
        {
            "organization_id": str(organization.id),
            "account_name": "World Communication",
            "bank_name": "WCDMS Bank",
            "branch_name": "Kolkata",
            "account_number": "1234567890",
            "ifsc": "WCDM0000001",
            "is_default": True,
        },
    )
    payment = await master(
        client,
        admin,
        "payment-terms",
        {
            "code": "INV-30D",
            "name": "Thirty Days",
            "description": "Pay within thirty days",
            "due_days": 30,
        },
    )
    terms_set = await master(
        client,
        admin,
        "terms-condition-sets",
        {"code": "INV-GEN", "name": "Invoice General", "context": "INVOICE"},
    )
    terms = (
        await client.post(
            f"/api/v1/master-data/terms-condition-sets/{terms_set['id']}/versions",
            json={"content": "Payment and delivery terms.", "effective_from": "2026-08-24"},
            headers=auth(admin),
        )
    ).json()
    return {
        "project": project,
        "organization": organization,
        "customer_id": customer_id,
        "address": address,
        "bank": bank,
        "payment": payment,
        "terms": terms,
        "challan": challan,
    }


async def bank_for(client, super_admin, organization):
    return await master(
        client,
        super_admin,
        "bank-accounts",
        {
            "organization_id": str(organization.id),
            "account_name": "World Communication",
            "bank_name": "Contract Bank",
            "account_number": "9876543210",
            "ifsc": "WCDM0000002",
        },
    )


async def setup_railway_billing(client):
    """Railway dispatch plus a bank account, ready for invoicing."""
    await setup_railway_dispatch(client)
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-RLY-D")
        )
    await bank_for(client, super_admin, organization)


async def setup_variation_billing(client):
    """Variation-origin dispatch plus a bank account, ready for invoicing."""
    await setup_variation_dispatch(client)
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        organization = await session.scalar(
            select(Organization).where(Organization.code == "WC-P5")
        )
    await bank_for(client, super_admin, organization)


async def billing_context(session, scope):
    """The dispatched challan of a scope, exposing the addresses an invoice needs."""
    from types import SimpleNamespace

    challan = await session.scalar(
        select(SupplyChallan)
        .options(selectinload(SupplyChallan.lines))
        .where(SupplyChallan.business_scope == scope)
    )
    return SimpleNamespace(
        id=challan.id,
        project_id=challan.project_id,
        loa_id=challan.loa_id,
        customer_party_id=challan.customer_party_id,
        railway_division_id=challan.railway_division_id,
        railway_authority_id=challan.consignee_authority_id,
        bill_to_railway_address_id=challan.ship_to_railway_address_id,
        ship_to_railway_address_id=challan.ship_to_railway_address_id,
        bill_to_party_address_id=challan.ship_to_party_address_id,
        ship_to_party_address_id=challan.ship_to_party_address_id,
        lines=challan.lines,
    )
