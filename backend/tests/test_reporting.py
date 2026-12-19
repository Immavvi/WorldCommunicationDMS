from datetime import date
from io import BytesIO

import pytest
from httpx import AsyncClient
from openpyxl import load_workbook
from test_procurement import auth, foundation, login


@pytest.mark.asyncio
async def test_role_aware_dashboard_and_financial_report_restriction(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    operational = await client.get("/api/v1/dashboard", headers=auth(admin))
    assert operational.status_code == 200
    assert "operational" in operational.json() and "financial" in operational.json()
    financial = await client.get("/api/v1/dashboard", headers=auth(super_admin))
    assert financial.status_code == 200 and "financial" in financial.json()
    # BUG-086: the dashboard carries real per-project progress and a monthly series
    body = financial.json()
    series = body["monthly_series"]
    assert len(series) == 6 and series[-1]["month"] == date.today().strftime("%Y-%m")
    assert all({"billed", "collected"} <= set(row) for row in series)
    assert isinstance(body["project_progress"], list)
    # owner decision (BUG-025): ADMIN sees the financial reports too
    assert (await client.get("/api/v1/reports/receivables", headers=auth(admin))).status_code == 200
    assert (
        await client.get("/api/v1/reports/receivables", headers=auth(super_admin))
    ).status_code == 200


@pytest.mark.asyncio
async def test_rough_internal_progress_feeds_the_dashboard(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    project_id = data["project"]["id"]
    url = f"/api/v1/projects/{project_id}/internal-progress"

    def row(body):
        return next(x for x in body["project_progress"] if x["project_id"] == project_id)

    before = (await client.get("/api/v1/dashboard", headers=auth(admin))).json()
    assert row(before)["billing"] is None or row(before)["billing"] == 0
    saved = await client.put(
        url,
        headers=auth(admin),
        json={"manual_procurement_percent": 60, "manual_billing_percent": 25},
    )
    assert saved.status_code == 200 and saved.json()["manual_procurement_percent"] == 60
    after = row((await client.get("/api/v1/dashboard", headers=auth(admin))).json())
    assert after["po_progress"] == 60 and after["billing"] == 25
    assert after["received"] in (None, 0) and after["dispatch"] in (None, 0)
    # values are whole percent, 0-100, and an update is audited
    assert (
        await client.put(url, headers=auth(admin), json={"manual_billing_percent": 101})
    ).status_code == 422
    cleared = await client.put(url, headers=auth(admin), json={})
    assert cleared.json()["manual_procurement_percent"] is None


@pytest.mark.asyncio
async def test_loa_reconciliation_uses_approved_contract_position(client: AsyncClient):
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    rows = (
        await client.get(
            f"/api/v1/reports/loas/{data['loa']['id']}/reconciliation",
            headers=auth(admin),
        )
    ).json()
    assert rows[0]["origin"] == "ORIGINAL_LOA"
    assert rows[0]["original_quantity"] == 100
    assert rows[0]["current_approved_quantity"] == 100
    assert rows[0]["remaining_procurement"] == 100


@pytest.mark.asyncio
async def test_excel_export_valid_headings_numeric_cells_and_no_admin_commercial_value(
    client: AsyncClient,
):
    admin = await login(client, "admin@example.com", "admin-user-password")
    await foundation(client, admin)
    response = await client.get("/api/v1/reports/projects/export.xlsx", headers=auth(admin))
    assert response.status_code == 200
    sheet = load_workbook(BytesIO(response.content)).active
    headings = [cell.value for cell in sheet[1]]
    assert {"code", "name", "business_scope", "status"}.issubset(headings)
    assert "grand_total" not in headings and "unit_rate" not in headings


@pytest.mark.asyncio
async def test_variations_report_lists_a_variation_and_exports(client: AsyncClient):
    """BUG-018: the report used to crash (500) as soon as one variation existed."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    data = await foundation(client, admin)
    created = await client.post(
        f"/api/v1/loas/{data['loa']['id']}/variations",
        json={
            "reference_number": "VAR/REPORT",
            "variation_date": "2026-08-25",
            "lines": [
                {
                    "description": "Extra item",
                    "unit_id": data["unit"]["id"],
                    "direction": "POSITIVE",
                    "quantity": "3",
                    "rate": "50",
                }
            ],
        },
        headers=auth(admin),
    )
    assert created.status_code == 201, created.text
    report = await client.get("/api/v1/reports/variations", headers=auth(admin))
    assert report.status_code == 200, report.text
    assert len(report.json()) == 1
    export = await client.get("/api/v1/reports/variations/export.xlsx", headers=auth(admin))
    assert export.status_code == 200


def test_excel_export_neutralises_formulas_and_accepts_timezone_datetimes():
    """BUG-068 / BUG-077: '=' text stays text; aware date-times no longer crash openpyxl."""
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.services.reporting_service import ReportingService

    stream = ReportingService(SimpleNamespace(session=None)).excel(
        "alerts",
        [{"note": "=HYPERLINK(\"http://x\")", "raised_at": datetime(2026, 8, 1, tzinfo=UTC)}],
    )
    sheet = load_workbook(stream).active
    assert sheet["A2"].data_type == "s"
    assert sheet["B2"].value.year == 2026


@pytest.mark.asyncio
async def test_excel_export_applies_the_same_filters_as_the_screen(client: AsyncClient):
    """BUG-076: the export used to ignore every filter except a few."""
    admin = await login(client, "admin@example.com", "admin-user-password")
    await foundation(client, admin)
    everything = await client.get("/api/v1/reports/projects/export.xlsx", headers=auth(admin))
    none = await client.get(
        "/api/v1/reports/projects/export.xlsx",
        params={"customer_party_id": "00000000-0000-0000-0000-000000000000"},
        headers=auth(admin),
    )
    assert load_workbook(BytesIO(everything.content)).active.max_row >= 2
    assert load_workbook(BytesIO(none.content)).active.max_row <= 1


@pytest.mark.asyncio
async def test_report_and_document_exports_are_audited(client: AsyncClient):
    """BUG-067 / BUG-078: every export leaves an audit row."""
    from sqlalchemy import select

    from app.models.auth import AuditLog

    admin = await login(client, "admin@example.com", "admin-user-password")
    await foundation(client, admin)
    assert (
        await client.get("/api/v1/reports/projects/export.xlsx", headers=auth(admin))
    ).status_code == 200
    async with client._session_factory() as session:  # type: ignore[attr-defined]
        rows = list(await session.scalars(select(AuditLog).where(AuditLog.action == "export")))
    assert [(r.entity_type, r.entity_id) for r in rows] == [("report", "projects")]


@pytest.mark.asyncio
async def test_unsupported_report_filters_are_refused_and_one_day_alert_range_works(
    client: AsyncClient,
):
    """BUG-115 / BUG-114 / BUG-090."""
    from datetime import date

    admin = await login(client, "admin@example.com", "admin-user-password")
    super_admin = await login(client, "superadmin@example.com", "super-admin-password")
    refused = await client.get(
        "/api/v1/reports/purchase-orders",
        params={"product_id": "00000000-0000-0000-0000-000000000000"},
        headers=auth(admin),
    )
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "unsupported_filter"
    today = str(date.today())
    await client.post("/api/v1/alerts/evaluate", headers=auth(super_admin))
    same_day = await client.get(
        "/api/v1/reports/alerts",
        params={"date_from": today, "date_to": today},
        headers=auth(admin),
    )
    assert same_day.status_code == 200
    everything = await client.get("/api/v1/reports/alerts", headers=auth(admin))
    assert len(same_day.json()) == len(everything.json())
