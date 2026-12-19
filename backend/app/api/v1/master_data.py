from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, UploadFile, status
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_roles
from app.db.session import DB_SESSION
from app.models.auth import User
from app.repositories.master_data_repository import MasterDataRepository
from app.schemas.master_data import (
    MasterDataListResponse,
    MasterDataResponse,
    MasterDataWrite,
    ModelPriceCreate,
    ModelPriceResponse,
    TermsVersionCreate,
    TermsVersionResponse,
)
from app.services.bootstrap_service import ADMIN_ROLE, SUPER_ADMIN_ROLE
from app.services.catalogue_import_service import CatalogueImportService, template_bytes
from app.services.master_data_service import MasterDataService

router = APIRouter(prefix="/master-data", tags=["master-data"])
MasterManager = Depends(require_roles(SUPER_ADMIN_ROLE, ADMIN_ROLE))
FINANCIAL_RESOURCES = {"bank-accounts", "gst-registrations", "tax-rate-sets"}
PrimaryOrganizationManager = Depends(require_roles(SUPER_ADMIN_ROLE))


def ensure_write_access(resource: str, current_user: User) -> None:
    if resource in FINANCIAL_RESOURCES and not any(
        role.name == SUPER_ADMIN_ROLE for role in current_user.roles
    ):
        from app.core.errors import AppError

        raise AppError(403, "authorization_denied", "SUPER-ADMIN access is required.")


def get_service(session: AsyncSession = DB_SESSION) -> MasterDataService:
    return MasterDataService(MasterDataRepository(session))


@router.get("/product-catalogue/template")
async def catalogue_template(_: User = MasterManager) -> Response:
    return Response(
        template_bytes(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="product-catalogue-template.xlsx"'},
    )


@router.post("/product-catalogue/import")
async def import_catalogue(
    file: UploadFile = File(...),
    apply: bool = Query(default=False),
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> dict:
    content = await file.read(5 * 1024 * 1024 + 1)
    return await CatalogueImportService(service).run(
        file.filename or "", content, current_user.id, apply
    )


@router.get("/product-model-prices/current")
async def current_model_prices(
    _: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> dict[str, Decimal]:
    """Model id -> the price in force today."""
    return await service.current_model_prices(date.today())


@router.get("/product-models/{model_id}/prices", response_model=list[ModelPriceResponse])
async def model_price_history(
    model_id: UUID,
    _: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> list[ModelPriceResponse]:
    return [
        ModelPriceResponse(
            id=row.id,
            price=row.price,
            effective_from=row.effective_from,
            reason=row.reason,
            changed_by=name or email,
            created_at=row.created_at,
        )
        for row, name, email in await service.model_price_history(model_id)
    ]


@router.post(
    "/product-models/{model_id}/prices",
    response_model=ModelPriceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def change_model_price(
    model_id: UUID,
    payload: ModelPriceCreate,
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> ModelPriceResponse:
    row = await service.change_model_price(
        model_id, payload.price, payload.effective_from, payload.reason, current_user.id
    )
    return ModelPriceResponse(
        id=row.id,
        price=row.price,
        effective_from=row.effective_from,
        reason=row.reason,
        changed_by=current_user.display_name or current_user.email,
        created_at=row.created_at,
    )


@router.post(
    "/terms-condition-sets/{terms_set_id}/versions",
    response_model=TermsVersionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_terms_version(
    terms_set_id: UUID,
    payload: TermsVersionCreate,
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> TermsVersionResponse:
    version = await service.create_terms_version(
        terms_set_id, payload.content, payload.effective_from, current_user.id
    )
    return TermsVersionResponse.model_validate(version)


@router.get(
    "/terms-condition-sets/{terms_set_id}/versions",
    response_model=list[TermsVersionResponse],
)
async def list_terms_versions(
    terms_set_id: UUID,
    _: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> list[TermsVersionResponse]:
    await service.get("terms-condition-sets", terms_set_id)
    return [
        TermsVersionResponse.model_validate(version)
        for version in await service.repository.list_terms_versions(terms_set_id)
    ]


@router.get("/{resource}", response_model=MasterDataListResponse)
async def list_master_data(
    resource: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    active: bool | None = None,
    _: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> MasterDataListResponse:
    items, total = await service.list(resource, offset, limit, active)
    return MasterDataListResponse(items=items, total=total, offset=offset, limit=limit)


@router.post(
    "/organizations/{organization_id}/set-primary",
    response_model=MasterDataResponse,
)
async def set_primary_organization(
    organization_id: UUID,
    current_user: User = PrimaryOrganizationManager,
    service: MasterDataService = Depends(get_service),
) -> MasterDataResponse:
    return await service.set_primary_organization(organization_id, current_user.id)


@router.post("/{resource}", response_model=MasterDataResponse, status_code=status.HTTP_201_CREATED)
async def create_master_data(
    resource: str,
    payload: MasterDataWrite,
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> MasterDataResponse:
    ensure_write_access(resource, current_user)
    return await service.create(resource, payload, current_user.id)


@router.patch("/{resource}/{record_id}", response_model=MasterDataResponse)
async def update_master_data(
    resource: str,
    record_id: UUID,
    payload: MasterDataWrite,
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> MasterDataResponse:
    ensure_write_access(resource, current_user)
    return await service.update(resource, record_id, payload, current_user.id)


@router.patch("/{resource}/{record_id}/active", response_model=MasterDataResponse)
async def set_master_data_active(
    resource: str,
    record_id: UUID,
    active: bool,
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> MasterDataResponse:
    ensure_write_access(resource, current_user)
    return await service.set_active(resource, record_id, active, current_user.id)


@router.delete("/{resource}/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_master_data(
    resource: str,
    record_id: UUID,
    current_user: User = MasterManager,
    service: MasterDataService = Depends(get_service),
) -> None:
    ensure_write_access(resource, current_user)
    await service.delete(resource, record_id, current_user.id)
