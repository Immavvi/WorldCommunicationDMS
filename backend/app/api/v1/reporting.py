from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_roles
from app.core.errors import AppError
from app.db.session import DB_SESSION
from app.models.auth import AuditLog, User
from app.repositories.reporting_repository import MODELS, ReportingRepository
from app.services.bootstrap_service import ADMIN_ROLE, SUPER_ADMIN_ROLE
from app.services.reporting_service import FINANCE, ReportingService

router = APIRouter(tags=["reporting"])
Manager = Depends(require_roles(SUPER_ADMIN_ROLE, ADMIN_ROLE))


def service(session: AsyncSession = DB_SESSION):
    return ReportingService(ReportingRepository(session))


def sees_finance(user) -> bool:
    """Owner decision (BUG-025): ADMIN and SUPER-ADMIN both see and use the financial data."""
    return any(r.name in {SUPER_ADMIN_ROLE, ADMIN_ROLE} for r in user.roles)


def guard(name, user):
    if name in FINANCE and not sees_finance(user):
        raise AppError(
            403,
            "financial_report_denied",
            "You do not have access to this financial report.",
        )


def _scope_alerts(name, filters, user) -> None:
    """ADMIN sees only the alerts meant for ADMIN or for them personally."""
    if name == "alerts" and not any(r.name == SUPER_ADMIN_ROLE for r in user.roles):
        filters["alert_viewer_user_id"] = user.id


@router.get("/dashboard")
async def dashboard(user: User = Manager, reports: ReportingService = Depends(service)):
    return await reports.dashboard(user.id, sees_finance(user))


def report_filters(
    date_from: date | None = None,
    date_to: date | None = None,
    financial_year: str | None = None,
    project_id: UUID | None = None,
    loa_id: UUID | None = None,
    status: str | None = None,
    customer_party_id: UUID | None = None,
    vendor_party_id: UUID | None = None,
    railway_division_id: UUID | None = None,
    product_id: UUID | None = None,
    oem_party_id: UUID | None = None,
) -> dict:
    """One filter set shared by the on-screen report and its Excel export."""
    if financial_year:
        try:
            start = int(financial_year.split("-")[0])
            date_from = date(start, 4, 1)
            date_to = date(start + 1, 3, 31)
        except ValueError:
            raise AppError(
                422, "invalid_financial_year", "Use a starting year such as 2026-27."
            ) from None
    values = {
        "date_from": date_from,
        "date_to": date_to,
        "project_id": project_id,
        "loa_id": loa_id,
        "status": status,
        "customer_party_id": customer_party_id,
        "vendor_party_id": vendor_party_id,
        "railway_division_id": railway_division_id,
        "product_id": product_id,
        "oem_party_id": oem_party_id,
    }
    return {key: value for key, value in values.items() if value is not None}


@router.get("/reports/{name}")
async def report(
    name: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    filters: dict = Depends(report_filters),
    user: User = Manager,
    reports: ReportingService = Depends(service),
):
    if name not in MODELS and name != "receivables":
        raise AppError(404, "report_not_found", "Report does not exist.")
    guard(name, user)
    _scope_alerts(name, filters, user)
    return await reports.report(name, filters, sees_finance(user), offset, limit)


@router.get("/reports/projects/{project_id}/summary")
async def project_summary(
    project_id: UUID, user: User = Manager, reports: ReportingService = Depends(service)
):
    project = await reports.report("projects", {"project_id": project_id}, sees_finance(user), 0, 1)
    if not project:
        raise AppError(404, "project_not_found", "Project does not exist.")
    result = {
        "project": project[0],
        "purchase_orders": await reports.report(
            "purchase-orders", {"project_id": project_id}, sees_finance(user), 0, 1000
        ),
        "receipts": await reports.report(
            "receipts", {"project_id": project_id}, sees_finance(user), 0, 1000
        ),
        "challans": await reports.report(
            "challans", {"project_id": project_id}, sees_finance(user), 0, 1000
        ),
        "alerts": await reports.report(
            "alerts", {"project_id": project_id}, sees_finance(user), 0, 1000
        ),
    }
    if sees_finance(user):
        result.update(
            proforma_invoices=await reports.report(
                "proforma-invoices", {"project_id": project_id}, True, 0, 1000
            ),
            tax_invoices=await reports.report(
                "tax-invoices", {"project_id": project_id}, True, 0, 1000
            ),
            receivables=await reports.report(
                "receivables", {"project_id": project_id}, True, 0, 1000
            ),
        )
    return result


@router.get("/reports/loas/{loa_id}/reconciliation")
async def reconciliation(
    loa_id: UUID, user: User = Manager, reports: ReportingService = Depends(service)
):
    return await reports.loa_reconciliation(loa_id, sees_finance(user))


@router.get("/reports/{name}/export.xlsx")
async def export(
    name: str,
    filters: dict = Depends(report_filters),
    user: User = Manager,
    reports: ReportingService = Depends(service),
):
    if name not in MODELS and name != "receivables":
        raise AppError(404, "report_not_found", "Report does not exist.")
    guard(name, user)
    _scope_alerts(name, filters, user)
    rows = await reports.report(name, filters, sees_finance(user), 0, 10000)
    stream = reports.excel(name, rows)
    reports.session.add(
        AuditLog(
            actor_user_id=user.id,
            action="export",
            entity_type="report",
            entity_id=name,
            new_value={"rows": len(rows), "filters": {k: str(v) for k, v in filters.items()}},
        )
    )
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="wcdms-{name}-{date.today()}.xlsx"'},
    )
