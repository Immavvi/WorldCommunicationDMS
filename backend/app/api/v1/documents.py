from uuid import UUID

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import require_roles
from app.db.session import DB_SESSION
from app.document_engine.service import DocumentExportService
from app.models.auth import AuditLog, User
from app.services.bootstrap_service import ADMIN_ROLE, SUPER_ADMIN_ROLE

router = APIRouter(tags=["document-exports"])
Manager = Depends(require_roles(SUPER_ADMIN_ROLE, ADMIN_ROLE))


@router.get("/documents/{document_type}/{document_id}/{output_format}")
async def export_document(
    document_type: str,
    document_id: UUID,
    output_format: str,
    user: User = Manager,
    session: AsyncSession = DB_SESSION,
):
    content, media_type, filename = await DocumentExportService(session).export(
        document_type, document_id, output_format
    )
    session.add(
        AuditLog(
            actor_user_id=user.id,
            action="export",
            entity_type=document_type,
            entity_id=str(document_id),
            new_value={"format": output_format, "filename": filename},
        )
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
