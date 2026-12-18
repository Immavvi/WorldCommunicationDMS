import hashlib
import logging
import re
import shutil
import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from uuid import UUID

from fastapi import UploadFile
from sqlalchemy.exc import IntegrityError

from app.core.config import Settings
from app.core.errors import AppError
from app.models.loa_imports import (
    RailwayLoaImport,
    RailwayLoaImportGroup,
    RailwayLoaImportLine,
    RailwayLoaImportSchedule,
)
from app.models.master_data import (
    RailwayAuthority,
    RailwayAuthorityRole,
    RailwayDivision,
    RailwayZone,
)
from app.repositories.contract_repository import ContractRepository
from app.repositories.loa_import_repository import RailwayLoaImportRepository
from app.schemas.contracts import LoaCreate, LoaItemCreate
from app.schemas.loa_imports import LoaImportApproval, LoaImportReview
from app.services.contract_service import ContractService
from app.services.loa_extraction import (
    ExcelLoaExtractor,
    ExtractedLoa,
    PdfLoaExtractor,
    derive_completion_date,
)
from app.services.railway_reference import known_division, known_zone

MONEY = Decimal("0.01")
ALLOWED_EXTENSIONS = {
    ".pdf": "application/pdf",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def normalized(value: str | None) -> str:
    if not value:
        return ""
    return re.sub(
        r"\b(?:railway|rly|division|zone|authority|consignee)\b|[^a-z0-9]",
        "",
        value.lower(),
    )


def master_terms(record, *fields: str) -> set[str]:
    terms = {
        normalized(str(getattr(record, field, "")))
        for field in fields
        if getattr(record, field, None)
    }
    terms.update(normalized(str(alias)) for alias in getattr(record, "aliases", []) or [])
    return {term for term in terms if term}


class RailwayLoaImportService:
    def __init__(self, repository: RailwayLoaImportRepository, settings: Settings) -> None:
        self.repository = repository
        self.settings = settings
        self.storage_root = settings.document_storage_root / "loa"

    async def upload(self, file: UploadFile, actor_id: UUID) -> RailwayLoaImport:
        filename = file.filename or ""
        if (
            not filename
            or Path(filename).name != filename
            or any(char in filename for char in ("/", "\\", "\x00"))
        ):
            raise AppError(422, "unsafe_filename", "The uploaded filename is invalid.")
        extension = Path(filename).suffix.lower()
        if extension not in ALLOWED_EXTENSIONS:
            raise AppError(
                415, "unsupported_loa_source", "Only PDF and XLSX Railway LOAs are supported."
            )
        import_id = uuid.uuid4()
        directory = self.storage_root / str(import_id)
        destination = directory / f"original{extension}"
        directory.mkdir(parents=True, exist_ok=False)
        digest = hashlib.sha256()
        size = 0
        try:
            with destination.open("xb") as output:
                while chunk := await file.read(1024 * 1024):
                    size += len(chunk)
                    if size > self.settings.loa_upload_max_bytes:
                        raise AppError(
                            413,
                            "loa_file_too_large",
                            "The Railway LOA exceeds the upload size limit.",
                        )
                    digest.update(chunk)
                    output.write(chunk)
            self._validate_signature(destination, extension)
        except Exception:
            shutil.rmtree(directory, ignore_errors=True)
            raise
        record = RailwayLoaImport(
            id=import_id,
            original_filename=filename,
            storage_key=f"loa/{import_id}/original{extension}",
            mime_type=ALLOWED_EXTENSIONS[extension],
            extension=extension.lstrip("."),
            size_bytes=size,
            sha256=digest.hexdigest(),
            uploaded_by_user_id=actor_id,
            lines=[],
            schedules=[],
        )
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "upload",
            record.id,
            None,
            {
                "original_filename": filename,
                "mime_type": record.mime_type,
                "size_bytes": size,
            },
        )
        await self.extract(record, actor_id)
        return await self.get(record.id)

    def _validate_signature(self, path: Path, extension: str) -> None:
        signature = path.read_bytes()[:8]
        valid = (
            signature.startswith(b"%PDF-")
            if extension == ".pdf"
            else signature.startswith(b"PK\x03\x04")
        )
        if not valid:
            raise AppError(415, "invalid_loa_file", "File content does not match its extension.")

    def file_path(self, record: RailwayLoaImport) -> Path:
        root = self.settings.document_storage_root.resolve()
        path = (root / record.storage_key).resolve()
        if not path.is_relative_to(root):
            raise AppError(
                500, "invalid_storage_reference", "Stored document reference is invalid."
            )
        return path

    async def get(self, import_id: UUID) -> RailwayLoaImport:
        record = await self.repository.get(import_id)
        if record is None:
            raise AppError(404, "loa_import_not_found", "Railway LOA import does not exist.")
        record.boq_readiness_issues = self.boq_readiness_issues(record)
        return record

    async def list(self) -> list[RailwayLoaImport]:
        records = await self.repository.list()
        for record in records:
            record.boq_readiness_issues = self.boq_readiness_issues(record)
        return records

    async def extract(self, record: RailwayLoaImport, actor_id: UUID) -> RailwayLoaImport:
        if record.status in {"APPROVED", "CANCELLED"}:
            raise AppError(
                409, "loa_import_locked", "This Railway LOA import cannot be extracted again."
            )
        record.status = "EXTRACTING"
        record.extraction_error = None
        await self.repository.save(record)
        try:
            path = self.file_path(record)
            result = (
                ExcelLoaExtractor().extract(path)
                if record.extension == "xlsx"
                else PdfLoaExtractor().extract(path)
            )
            await self._apply_extraction(record, result)
            record.status = "NEEDS_REVIEW"
            record.extracted_at = datetime.now(UTC)
            self.repository.audit(
                actor_id,
                "extract",
                record.id,
                None,
                {
                    "method": result.method,
                    "warnings": len(result.warnings),
                    "boq_lines": len(result.lines),
                },
            )
        except Exception as exc:
            record.status = "EXTRACTION_FAILED"
            logging.getLogger("wcdms").exception("LOA extraction failed for %s", record.id)
            # the raw error can hold server folder paths and commands: store a plain reason
            record.extraction_error = (
                "The document could not be read automatically "
                f"({type(exc).__name__}). Retry, or create the LOA manually."
            )
            self.repository.audit(
                actor_id,
                "extraction_failed",
                record.id,
                None,
                {
                    "error_type": type(exc).__name__,
                },
            )
        await self.repository.save(record)
        return record

    async def retry(self, import_id: UUID, actor_id: UUID) -> RailwayLoaImport:
        record = await self.get(import_id)
        self.repository.audit(
            actor_id, "retry_extraction", record.id, {"status": record.status}, None
        )
        await self.extract(record, actor_id)
        return await self.get(import_id)

    async def _apply_extraction(self, record: RailwayLoaImport, result: ExtractedLoa) -> None:
        record.extraction_method = result.method
        record.extraction_warnings = result.warnings
        record.loa_number = result.loa_number
        record.tender_reference = result.tender_reference
        record.loa_date = result.loa_date.date() if result.loa_date else None
        record.loa_date_provenance = result.loa_date_provenance
        record.loa_date_source = result.loa_date_source
        record.completion_period = result.completion_period
        record.completion_date = result.completion_date.date() if result.completion_date else None
        record.completion_date_provenance = result.completion_date_provenance
        record.work_description = result.work_description
        record.contract_value = result.contract_value
        zone_known = known_zone(result.zone_text)
        division_known = known_division(
            result.division_text, zone_known.code if zone_known else None
        )
        # Short forms (N F, CKP, KIR…) are shown and stored as their official names.
        record.extracted_division_text = (
            division_known.name if division_known else result.division_text
        )
        record.extracted_zone_text = zone_known.name if zone_known else result.zone_text
        record.authority_text = result.authority_text
        record.authority_candidates = result.authority_candidates
        record.boq_reconciliation = result.boq_reconciliation
        divisions, zones, authorities, units, hsn_codes = await self._masters()
        division = self._resolve_railway_masters(record, divisions, zones, authorities)
        if division and division.customer_party_id:
            record.issuing_party_id = division.customer_party_id
        projects = await self.repository.projects(record.railway_division_id)
        record.project_candidates = [
            {
                "id": str(project.id),
                "code": project.code,
                "name": project.name,
                "reason": (
                    "Same Railway Division and tender/work reference"
                    if normalized(record.tender_reference)
                    and normalized(record.tender_reference) == normalized(project.work_reference)
                    else "Same Railway Division and similar work description"
                )
                + "; owner confirmation required",
            }
            for project in projects
            if (
                normalized(record.work_description) in normalized(project.name)
                or normalized(project.name) in normalized(record.work_description)
                or (
                    normalized(record.tender_reference)
                    and normalized(record.tender_reference) == normalized(project.work_reference)
                )
            )
        ]
        record.lines = []
        record.schedules = []
        groups_by_key: dict[str, RailwayLoaImportGroup] = {}
        for schedule_data in result.schedules:
            schedule = RailwayLoaImportSchedule(
                sequence=schedule_data["sequence"],
                source_key=schedule_data["source_key"],
                title_raw=schedule_data["title_raw"],
                title_normalized=schedule_data["title_normalized"],
                source_page_start=schedule_data.get("source_page_start"),
                source_page_end=schedule_data.get("source_page_end"),
                source_total=schedule_data.get("source_total"),
                extracted_total=schedule_data.get("extracted_total"),
                difference=schedule_data.get("difference"),
                reconciliation_status=schedule_data["reconciliation_status"],
                groups=[],
            )
            for group_data in schedule_data["groups"]:
                group = RailwayLoaImportGroup(
                    sequence=group_data["sequence"],
                    source_key=group_data["source_key"],
                    title_raw=group_data["title_raw"],
                    title_normalized=group_data["title_normalized"],
                    source_kind=group_data["source_kind"],
                    source_page_start=group_data.get("source_page_start"),
                    source_page_end=group_data.get("source_page_end"),
                    source_total=group_data.get("source_total"),
                    extracted_total=group_data.get("extracted_total"),
                    difference=group_data.get("difference"),
                    reconciliation_status=group_data["reconciliation_status"],
                )
                schedule.groups.append(group)
                groups_by_key[group.source_key] = group
            record.schedules.append(schedule)
        for index, line in enumerate(result.lines, 1):
            unit = self._match_unit(line.unit_text, units)
            hsn = self._match(line.hsn_text, hsn_codes, "code")
            record.lines.append(
                RailwayLoaImportLine(
                    line_number=index,
                    candidate_key=line.candidate_key,
                    source_order=line.source_order,
                    group=groups_by_key.get(line.group_key or ""),
                    item_number=None,
                    item_code=None,
                    description=line.description,
                    description_raw=line.description_raw,
                    description_normalized=line.description_normalized,
                    unit_text=line.unit_text,
                    uom_raw=line.uom_raw,
                    uom_normalized=line.uom_normalized,
                    unit_id=unit.id if unit else None,
                    hsn_text=line.hsn_text,
                    hsn_code_id=hsn.id if hsn else None,
                    quantity=line.quantity,
                    rate=line.rate,
                    amount=line.amount.quantize(MONEY, rounding=ROUND_HALF_UP)
                    if line.amount is not None
                    else None,
                    oem_make=line.oem_make,
                    model_number=line.model_number,
                    tax_text=line.tax_text,
                    remarks=line.remarks,
                    source_page=line.source_page,
                    source_page_start=line.source_page_start,
                    source_page_end=line.source_page_end,
                    source_serial=line.source_serial,
                    source_raw_text=line.source_raw_text,
                    extraction_outcome=line.extraction_outcome,
                    extraction_issue=line.extraction_issue,
                    extraction_method=line.extraction_method,
                    extraction_confidence=line.extraction_confidence,
                    extraction_issues=line.extraction_issues,
                )
            )
        duplicates = await self.repository.duplicate_loas(
            record.loa_number, record.railway_division_id, record.tender_reference
        )
        record.duplicate_candidates = [
            {"id": str(item.id), "loa_number": item.loa_number, "project_id": str(item.project_id)}
            for item in duplicates
        ]

    def _resolve_railway_masters(self, record, divisions, zones, authorities):
        zone_text = (
            known_zone(record.extracted_zone_text).name
            if known_zone(record.extracted_zone_text)
            else record.extracted_zone_text
        )
        zone = self._match(zone_text, zones, "code", "name") or self._match(
            record.extracted_zone_text, zones, "code", "name"
        )
        zone_code = (known_zone(zone.name) or known_zone(zone.code) or (None,))[0] if zone else None
        division_text = (
            known_division(record.extracted_division_text, zone_code).name
            if known_division(record.extracted_division_text, zone_code)
            else record.extracted_division_text
        )
        division = self._match(
            division_text,
            [item for item in divisions if zone is None or item.zone_id == zone.id],
            "code",
            "name",
        ) or self._match(
            record.extracted_division_text,
            [item for item in divisions if zone is None or item.zone_id == zone.id],
            "code",
            "name",
        )
        if division is None and not record.extracted_division_text:
            division = self._division_from_authorities(record, divisions, zone)
        record.railway_division_id = division.id if division else None
        record.railway_zone_id = zone.id if zone else division.zone_id if division else None
        record.authority_id = None
        resolved_candidates = []
        for stored_candidate in record.authority_candidates:
            candidate = dict(stored_candidate)
            compatible = [
                item
                for item in authorities
                if item.is_active
                and division is not None
                and item.division_id == division.id
                and (
                    candidate.get("role")
                    not in {
                        "ISSUING_AUTHORITY",
                        "EXECUTION_AUTHORITY",
                        "CONSIGNEE",
                    }
                    or candidate.get("role") in {role.role for role in item.roles}
                )
            ]
            authority, resolution = self._match_with_status(
                candidate.get("text"), compatible, "code", "name", "designation"
            )
            candidate["master_id"] = str(authority.id) if authority else None
            candidate["master_status"] = resolution
            candidate["master_detail"] = self._authority_resolution_detail(
                candidate, authorities, division, resolution
            )
            resolved_candidates.append(candidate)
            if authority and candidate.get("role") == "CONSIGNEE":
                record.authority_id = authority.id
        # JSON values must be replaced, not mutated in place, so SQLAlchemy persists
        # refreshed resolution metadata for an existing import.
        record.authority_candidates = resolved_candidates
        return division

    def _division_from_authorities(self, record, divisions, zone):
        """Railway designations end with the Division code, e.g. DSTE/SW/CKP -> CKP."""
        candidates = [
            item
            for item in divisions
            if item.is_active and (zone is None or item.zone_id == zone.id)
        ]
        found = {}
        for candidate in record.authority_candidates or []:
            for segment in re.split(r"[/\s,()-]+", str(candidate.get("text") or "")):
                match, status = self._match_with_exact_code(segment, candidates)
                if match is not None and status == "MATCHED":
                    found[match.id] = match
        return next(iter(found.values())) if len(found) == 1 else None

    @staticmethod
    def _match_with_exact_code(value, records):
        needle = normalized(value)
        if len(needle) < 2:
            return None, "NOT_CONFIGURED"
        exact = [item for item in records if needle in {normalized(item.code)}]
        return (exact[0], "MATCHED") if len(exact) == 1 else (None, "NOT_CONFIGURED")

    @staticmethod
    def _authority_resolution_detail(candidate, authorities, division, resolution: str) -> str:
        if resolution == "MATCHED":
            return "Exactly one active authority matched the Division and contextual role."
        if resolution == "AMBIGUOUS":
            return (
                "More than one active authority matched; select the intended master deliberately."
            )
        needle = normalized(candidate.get("text"))
        textual = [
            item
            for item in authorities
            if needle
            and any(
                needle in term or term in needle
                for term in master_terms(item, "code", "name", "designation")
            )
        ]
        if textual and all(not item.is_active for item in textual):
            return "A matching Railway Authority exists but is inactive."
        if (
            division is not None
            and textual
            and all(item.division_id != division.id for item in textual)
        ):
            return "Matching Railway Authority records belong to another Railway Division."
        role = candidate.get("role")
        in_division = [
            item for item in textual if division is None or item.division_id == division.id
        ]
        if in_division and all(
            role not in {entry.role for entry in item.roles} for item in in_division
        ):
            return f"Matching Railway Authority records do not support the {role} role."
        return "No compatible active Railway Authority is configured for this Division and role."

    async def resolve_masters(self, import_id: UUID, actor_id: UUID) -> RailwayLoaImport:
        record = await self.repository.get(import_id, lock=True)
        if record is None:
            raise AppError(404, "loa_import_not_found", "Railway LOA import does not exist.")
        if record.status in {"APPROVED", "CANCELLED"}:
            raise AppError(409, "loa_import_locked", "The import can no longer be edited.")
        divisions, zones, authorities, _, _ = await self._masters()
        self._resolve_railway_masters(record, divisions, zones, authorities)
        record.status = "READY_FOR_APPROVAL" if self._ready(record) else "NEEDS_REVIEW"
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "resolve_railway_masters",
            record.id,
            None,
            {
                "railway_zone_id": str(record.railway_zone_id) if record.railway_zone_id else None,
                "railway_division_id": str(record.railway_division_id)
                if record.railway_division_id
                else None,
            },
        )
        return await self.get(record.id)

    async def _masters(self):
        return (
            await self.repository.divisions(),
            await self.repository.zones(),
            await self.repository.authorities(),
            await self.repository.units(),
            await self.repository.hsn_codes(),
        )

    UNIT_SYNONYMS = {
        "metre": {"m", "mtr", "mtrs", "meter", "meters", "metre", "metres", "rm"},
        "kilometre": {"km", "kms", "kme", "kilometer", "kilometers", "kilometre", "kilometres"},
        "number": {"no", "nos", "nr", "number", "numbers"},
        "piece": {"pc", "pcs", "piece", "pieces"},
        "pair": {"pr", "prs", "pair", "pairs"},
        "set": {"set", "sets"},
    }

    @classmethod
    def _unit_key(cls, value: str | None) -> str:
        word = re.sub(r"[^a-z]", "", (value or "").lower())
        return next((key for key, forms in cls.UNIT_SYNONYMS.items() if word in forms), word)

    @classmethod
    def _match_unit(cls, value: str | None, units: list):
        """Match a unit exactly (after spelling variants); never by partial text.

        "Metre" must not pick "Kilometre" just because one word contains the other.
        """
        key = cls._unit_key(value)
        if not key:
            return None
        fields = ("code", "name", "symbol")
        found = [
            unit
            for unit in units
            if key in {cls._unit_key(getattr(unit, field, None)) for field in fields}
        ]
        return found[0] if len(found) == 1 else None

    @staticmethod
    def _match(value: str | None, records: list, *fields: str):
        return RailwayLoaImportService._match_with_status(value, records, *fields)[0]

    @staticmethod
    def _match_with_status(value: str | None, records: list, *fields: str):
        needle = normalized(value)
        if not needle:
            return None, "NOT_CONFIGURED"
        exact = [record for record in records if needle in master_terms(record, *fields)]
        if len(exact) == 1:
            return exact[0], "MATCHED"
        if len(exact) > 1:
            return None, "AMBIGUOUS"
        contained = [
            record
            for record in records
            if any(needle in term or term in needle for term in master_terms(record, *fields))
        ]
        if len(contained) == 1:
            return contained[0], "MATCHED"
        return None, "AMBIGUOUS" if contained else "NOT_CONFIGURED"

    async def review(
        self, import_id: UUID, payload: LoaImportReview, actor_id: UUID
    ) -> RailwayLoaImport:
        record = await self.repository.get(import_id, lock=True)
        if record is None:
            raise AppError(404, "loa_import_not_found", "Railway LOA import does not exist.")
        if record.status in {"APPROVED", "CANCELLED"}:
            raise AppError(409, "loa_import_locked", "The import can no longer be edited.")
        old_status = record.status
        values = payload.model_dump(exclude_unset=True)
        lines = values.pop("lines", None)
        if {"railway_zone_id", "railway_division_id", "authority_id"}.intersection(values):
            divisions, zones, authorities, _, _ = await self._masters()
            zone_id = values.get("railway_zone_id", record.railway_zone_id)
            division_id = values.get("railway_division_id", record.railway_division_id)
            authority_id = values.get("authority_id", record.authority_id)
            zone = next((item for item in zones if item.id == zone_id), None)
            division = next((item for item in divisions if item.id == division_id), None)
            if zone_id and zone is None:
                raise AppError(422, "invalid_railway_zone", "Select an active Railway Zone.")
            if division_id and division is None:
                raise AppError(
                    422, "invalid_railway_division", "Select an active Railway Division."
                )
            if zone and division and division.zone_id != zone.id:
                raise AppError(
                    422,
                    "railway_hierarchy_mismatch",
                    "The Railway Division does not belong to the selected Railway Zone.",
                )
            if authority_id:
                authority = next((item for item in authorities if item.id == authority_id), None)
                if authority is None or (division and authority.division_id != division.id):
                    raise AppError(
                        422,
                        "invalid_railway_authority",
                        "Select an active Railway Authority from the resolved Division.",
                    )
                if "CONSIGNEE" not in {role.role for role in authority.roles}:
                    raise AppError(
                        422,
                        "incompatible_railway_authority_role",
                        "The selected Railway Authority is not configured as a Consignee.",
                    )
                candidates = [dict(candidate) for candidate in record.authority_candidates]
                for candidate in candidates:
                    if candidate.get("role") == "CONSIGNEE":
                        candidate["master_id"] = str(authority.id)
                        candidate["master_status"] = "OWNER_MAPPED"
                record.authority_candidates = candidates
        if "completion_date" in values and values["completion_date"] != record.completion_date:
            record.completion_date_provenance = "OWNER_CORRECTED"
        if "loa_date" in values and values["loa_date"] != record.loa_date:
            record.loa_date_provenance = "OWNER_CORRECTED"
            record.loa_date_source = "Owner correction during import review"
            if (
                values["loa_date"]
                and record.completion_period
                and record.completion_date is None
                and record.completion_date_provenance == "WAITING_FOR_LOA_DATE"
            ):
                record.completion_date = derive_completion_date(
                    values["loa_date"], record.completion_period
                )
                record.completion_date_provenance = "DERIVED"
        for field, value in values.items():
            setattr(record, field, value)
        if lines is not None:
            existing_by_id = {str(line.id): line for line in record.lines}
            immutable_fields = {
                "candidate_key",
                "source_order",
                "group_id",
                "description_raw",
                "uom_raw",
                "source_page",
                "source_page_start",
                "source_page_end",
                "source_raw_text",
                "extraction_method",
                "extraction_confidence",
                "extraction_issues",
            }
            reviewed_lines = []
            owner_corrected: list[str] = []
            for index, line in enumerate(lines, 1):
                existing = existing_by_id.get(str(line.get("id")))
                values_for_line = {key: value for key, value in line.items() if key != "id"}
                if existing:
                    for field in immutable_fields:
                        values_for_line[field] = getattr(existing, field)
                if self._apply_owner_review(existing, values_for_line):
                    owner_corrected.append(str(values_for_line.get("source_serial")))
                values_for_line["item_code"] = None
                values_for_line["item_number"] = None
                values_for_line["description_normalized"] = values_for_line.get("description")
                values_for_line["uom_normalized"] = values_for_line.get("unit_text")
                reviewed_lines.append(RailwayLoaImportLine(line_number=index, **values_for_line))
            record.lines = reviewed_lines
            self._recalculate_totals(record)
            self._refresh_reconciliation(record)
        duplicates = await self.repository.duplicate_loas(
            record.loa_number, record.railway_division_id, record.tender_reference
        )
        record.duplicate_candidates = [
            {"id": str(item.id), "loa_number": item.loa_number, "project_id": str(item.project_id)}
            for item in duplicates
        ]
        record.status = "READY_FOR_APPROVAL" if self._ready(record) else "NEEDS_REVIEW"
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "review",
            record.id,
            {"status": old_status},
            {
                "status": record.status,
                "line_count": len(record.lines),
                "owner_corrected_source_rows": owner_corrected if lines is not None else [],
                "explicitly_ignored_source_rows": [
                    line.source_serial
                    for line in record.lines
                    if line.extraction_outcome == "EXPLICITLY_IGNORED_BY_OWNER"
                ],
            },
        )
        return await self.get(record.id)

    async def map_customer(
        self, import_id: UUID, customer_party_id: UUID, actor_id: UUID
    ) -> RailwayLoaImport:
        record = await self.repository.get(import_id, lock=True)
        if record is None:
            raise AppError(404, "loa_import_not_found", "Railway LOA import does not exist.")
        if record.status in {"APPROVED", "CANCELLED"}:
            raise AppError(409, "loa_import_locked", "The import can no longer be edited.")
        if record.railway_division_id is None:
            raise AppError(
                422,
                "railway_division_required",
                "Resolve the Railway Division before mapping a Customer.",
            )
        party = await self.repository.party(customer_party_id)
        if (
            party is None
            or not party.is_active
            or "CUSTOMER" not in {role.role for role in party.roles}
        ):
            raise AppError(
                422,
                "invalid_railway_customer",
                "Select an active Customer record for the Railway mapping.",
            )
        division = await self.repository.division(record.railway_division_id, lock=True)
        if division is None or not division.is_active:
            raise AppError(
                422,
                "invalid_railway_division",
                "The selected Railway Division is unavailable.",
            )
        old_party_id = division.customer_party_id
        division.customer_party_id = party.id
        record.issuing_party_id = party.id
        await self.repository.save(division)
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "map_railway_customer",
            record.id,
            {"customer_party_id": str(old_party_id) if old_party_id else None},
            {
                "railway_division_id": str(division.id),
                "customer_party_id": str(party.id),
            },
        )
        return await self.get(record.id)

    @staticmethod
    def division_creatable(record: RailwayLoaImport) -> bool:
        """The LOA names a Division (and a Zone) that can be added to Railway Master."""
        return bool(
            record.extracted_division_text
            and (record.railway_zone_id or record.extracted_zone_text)
        )

    @staticmethod
    def _master_names(
        text: str, *, zone: bool, zone_code: str | None = None
    ) -> tuple[str, str, list[str]]:
        """(code, name, aliases) for a Zone or Division named in an LOA, without guessing.

        Known Indian Railways abbreviations (N F, CKP, KIR…) resolve to their official names.
        """
        cleaned = re.sub(r"\s+", " ", text).strip()
        words = re.findall(r"[A-Za-z0-9]+", cleaned)
        if zone and (known_zone_record := known_zone(cleaned)):
            aliases = [*known_zone_record.aliases, cleaned]
            return (
                known_zone_record.code,
                known_zone_record.name,
                list(dict.fromkeys(aliases)),
            )
        if not zone and (known_division_record := known_division(cleaned, zone_code)):
            aliases = [cleaned, known_division_record.name]
            if known_division_record.code:
                aliases.append(known_division_record.code)
            return (
                known_division_record.code,
                known_division_record.name,
                list(dict.fromkeys(aliases)),
            )
        if zone:
            base = re.sub(r"(?i)\b(?:railways?|rly|zone)\b", "", cleaned).strip().title()
            name = f"{base} Railway"
            code = ("".join(word[0] for word in re.findall(r"[A-Za-z]+", base)) + "R").upper()
            return code[:20], name, [cleaned]
        code_like = cleaned.isupper() and len(words) == 1 and len(cleaned) <= 6
        name = cleaned if code_like else cleaned.title()
        code = "".join(words).upper()[:20]
        return code, name, [cleaned]

    async def _ensure_railway_masters(self, record: RailwayLoaImport, actor_id: UUID) -> None:
        """Create the Zone and Division named in the LOA when Railway Master has no match."""
        if record.railway_division_id is not None or not self.division_creatable(record):
            return
        zones = await self.repository.zones()
        zone = next((item for item in zones if item.id == record.railway_zone_id), None)
        created: dict[str, str] = {}
        try:
            async with self.repository.session.begin_nested():
                if zone is None:
                    code, name, aliases = self._master_names(record.extracted_zone_text, zone=True)
                    zone = RailwayZone(code=code, name=name, aliases=aliases)
                    await self.repository.save(zone)
                    created["zone"] = name
                code, name, aliases = self._master_names(
                    record.extracted_division_text,
                    zone=False,
                    zone_code=(known_zone(zone.name) or known_zone(zone.code) or (None,))[0],
                )
                division = RailwayDivision(zone_id=zone.id, code=code, name=name, aliases=aliases)
                await self.repository.save(division)
                created["division"] = name
        except IntegrityError as exc:
            raise AppError(
                409,
                "railway_master_exists",
                "The Zone or Division in this LOA already exists in Railway Master (possibly "
                "inactive). Activate it or select it before approving.",
            ) from exc
        record.railway_zone_id = zone.id
        record.railway_division_id = division.id
        self.repository.audit(actor_id, "create_railway_master_from_loa", record.id, None, created)

    async def _ensure_authorities(self, record: RailwayLoaImport, actor_id: UUID) -> None:
        """Add the officers named in the LOA to Railway Master when no master matches."""
        if record.railway_division_id is None:
            return
        created: list[str] = []
        candidates = []
        for stored in record.authority_candidates or []:
            candidate = dict(stored)
            text = str(candidate.get("text") or "").strip()
            role = candidate.get("role")
            if (
                candidate.get("master_id")
                or not text
                or role
                not in {
                    "ISSUING_AUTHORITY",
                    "EXECUTION_AUTHORITY",
                    "CONSIGNEE",
                }
            ):
                candidates.append(candidate)
                continue
            code = re.sub(r"[^A-Z0-9]", "", text.upper())[:30]
            try:
                async with self.repository.session.begin_nested():
                    authority = RailwayAuthority(
                        division_id=record.railway_division_id,
                        code=code,
                        name=text,
                        designation=text,
                        aliases=[text],
                    )
                    authority.roles = [RailwayAuthorityRole(role=role)]
                    await self.repository.save(authority)
            except IntegrityError:
                candidates.append(candidate)  # Already exists elsewhere; leave it unmapped.
                continue
            candidate["master_id"] = str(authority.id)
            candidate["master_status"] = "MATCHED"
            candidate["master_detail"] = "Added to Railway Master from this LOA on approval."
            if role == "CONSIGNEE":
                record.authority_id = authority.id
            created.append(text)
            candidates.append(candidate)
        record.authority_candidates = candidates
        if created:
            self.repository.audit(
                actor_id,
                "create_railway_authorities_from_loa",
                record.id,
                None,
                {"authorities": created},
            )

    async def _loa_authorities(self, record: RailwayLoaImport):
        """Bill-to (the division's Sr.DSTE) and consignee named in the LOA, when mapped."""

        def mapped(role: str):
            for candidate in record.authority_candidates or []:
                if candidate.get("role") == role and candidate.get("master_id"):
                    return UUID(str(candidate["master_id"]))
            return None

        bill_to = mapped("EXECUTION_AUTHORITY")
        if bill_to is None and record.railway_division_id:
            pattern = re.compile(r"sr\.?\s*dste", re.IGNORECASE)
            for authority in await self.repository.division_authorities(record.railway_division_id):
                if pattern.search(authority.designation or authority.name or ""):
                    bill_to = authority.id
                    break
        return bill_to, mapped("CONSIGNEE")

    @staticmethod
    def _ready(record: RailwayLoaImport) -> bool:
        return bool(
            record.project_id
            and (record.railway_division_id or RailwayLoaImportService.division_creatable(record))
            and record.loa_number
            and record.loa_date
            and record.work_description
            and record.contract_value is not None
            and record.lines
            and not RailwayLoaImportService.boq_readiness_issues(record)
        )

    @staticmethod
    def boq_readiness_issues(record: RailwayLoaImport) -> list[dict]:
        issues: list[dict] = []
        schedule_by_group = {
            group.id: schedule.title_normalized
            for schedule in getattr(record, "schedules", [])
            for group in schedule.groups
        }
        reconciliation = record.boq_reconciliation or {}
        if reconciliation.get("document_coverage_status") != "COMPLETE":
            issues.append(
                {
                    "scope": "RECONCILIATION",
                    "field": "document_coverage",
                    "message": "Source-document BOQ coverage is incomplete.",
                }
            )
        if reconciliation.get("complete") is not True:
            issues.append(
                {
                    "scope": "RECONCILIATION",
                    "field": "complete",
                    "message": "BOQ reconciliation is not complete.",
                }
            )
        if reconciliation.get("total_discrepancies", 0) != 0:
            issues.append(
                {
                    "scope": "RECONCILIATION",
                    "field": "totals",
                    "message": "One or more BOQ schedule/group totals do not reconcile.",
                }
            )
        for line in record.lines:
            if line.extraction_outcome == "EXPLICITLY_IGNORED_BY_OWNER":
                continue
            schedule = schedule_by_group.get(getattr(line, "group_id", None))
            label = RailwayLoaImportService._line_identity(
                schedule, line.source_serial, getattr(line, "candidate_key", None)
            )
            if line.extraction_outcome != "EXTRACTED":
                outcome = line.extraction_outcome.replace("_", " ").lower()
                issues.append(
                    {
                        "scope": "LINE",
                        "line_number": line.line_number,
                        "field": "outcome",
                        "message": f"{label}: source item remains {outcome}.",
                    }
                )
                continue
            required = {
                "Sn. No.": bool(line.source_serial and line.source_serial.strip()),
                "description": bool(line.description and line.description.strip()),
                "UOM": bool(line.unit_text or line.unit_id),
                "quantity": line.quantity is not None and line.quantity > 0,
                "rate": line.rate is not None and line.rate >= 0,
                "amount": line.amount is not None and line.amount >= 0,
            }
            for field, valid in required.items():
                if not valid:
                    issues.append(
                        {
                            "scope": "LINE",
                            "line_number": line.line_number,
                            "field": field,
                            "message": f"{label}: {field} is required.",
                        }
                    )
        return issues

    @staticmethod
    def _item_number(schedule: str | None, serial: str, prefix_schedule: bool) -> str:
        """Plain Sn. No., or ``B-1`` when several Schedules reuse the same serial."""
        return f"{schedule}-{serial}" if prefix_schedule and schedule else serial

    @classmethod
    def _assign_item_numbers(cls, lines, schedule_by_group, group_sequence) -> dict:
        """Unique item numbers per LOA, as plain as the LOA's own numbering allows.

        Sn. No. alone, else ``B-4`` (Schedule + Sn.), else ``B.2-4`` when a Schedule has several
        item groups that each restart their Sn. numbering. A Sn. repeated inside one group gets a
        running suffix so registration can never collide.
        """
        keyed = [line for line in lines if line.source_serial]

        def schedule_of(line):
            return schedule_by_group.get(line.group_id)

        def with_schedule(line):
            return cls._item_number(schedule_of(line), line.source_serial, True)

        def with_group(line):
            schedule, sequence = schedule_of(line), group_sequence.get(line.group_id)
            head = f"{schedule}.{sequence}" if schedule and sequence else schedule
            return f"{head}-{line.source_serial}" if head else line.source_serial

        for build in (lambda line: line.source_serial, with_schedule, with_group):
            numbers = {line.id: build(line) for line in keyed}
            if len(set(numbers.values())) == len(numbers):
                return numbers
        seen: dict[str, int] = {}
        for line in keyed:
            base = numbers[line.id]
            seen[base] = seen.get(base, 0) + 1
            if seen[base] > 1:
                numbers[line.id] = f"{base}#{seen[base]}"
        return numbers

    @staticmethod
    def _line_identity(
        schedule: str | None, source_serial: str | None, candidate_key: str | None
    ) -> str:
        schedule_label = schedule or "Unresolved schedule"
        if schedule and not schedule.lower().startswith("schedule"):
            schedule_label = f"Schedule {schedule}"
        if source_serial:
            return f"{schedule_label} - Sn. {source_serial}"
        suffix = candidate_key[:8] if candidate_key else "unresolved"
        return f"{schedule_label} - unresolved Sn. No. ({suffix})"

    @staticmethod
    def _apply_owner_review(existing, values: dict) -> bool:
        """Recompute a row's amount and clear the issues the owner has just corrected.

        Amount is always quantity x rate on the server. A flagged row becomes EXTRACTED only when
        every recorded issue has been addressed (a description problem needs a changed
        description, a numbers or unit problem needs changed numbers or unit) and the row is
        complete. Returns True when the owner's edit resolved the row.
        """
        quantity, rate = values.get("quantity"), values.get("rate")
        numbers_changed = (
            existing is None or quantity != existing.quantity or rate != existing.rate
        )
        if quantity is not None and rate is not None and (
            numbers_changed or values.get("amount") is None
        ):
            values["amount"] = (quantity * rate).quantize(Decimal("0.01"), ROUND_HALF_UP)
        if existing is None or existing.extraction_outcome != "NEEDS_REVIEW":
            return False
        description_changed = (values.get("description") or "").strip() != (
            existing.description or ""
        ).strip()
        other_changed = (
            numbers_changed
            or values.get("unit_id") != existing.unit_id
            or (values.get("unit_text") or "") != (existing.unit_text or "")
            or values.get("source_serial") != existing.source_serial
        )
        remaining = [
            issue
            for issue in (existing.extraction_issues or [])
            if not (
                description_changed
                if issue.startswith("Description")
                else other_changed
            )
        ]
        complete = bool(
            (values.get("source_serial") or "").strip()
            and (values.get("description") or "").strip()
            and (values.get("unit_text") or values.get("unit_id"))
            and quantity is not None
            and quantity > 0
            and rate is not None
            and rate >= 0
            and values.get("amount") is not None
        )
        values["extraction_issues"] = remaining
        values["extraction_issue"] = " ".join(remaining) or None
        if remaining or not complete:
            return False
        values["extraction_outcome"] = "EXTRACTED"
        return True

    @staticmethod
    def _recalculate_totals(record: RailwayLoaImport) -> None:
        """Re-total every group and schedule from the reviewed rows; re-check discrepancies."""
        tolerance = Decimal("0.01")
        by_group: dict = {}
        for line in record.lines:
            by_group.setdefault(line.group_id, []).append(line)
        stored = dict(record.boq_reconciliation or {})
        stored_schedules = {
            item.get("source_key"): item for item in stored.get("schedules", []) or []
        }
        group_discrepancies = schedule_discrepancies = 0
        for schedule in getattr(record, "schedules", []):
            schedule_json = stored_schedules.get(schedule.source_key, {})
            group_json = {
                item.get("source_key"): item for item in schedule_json.get("groups", []) or []
            }
            delta = Decimal("0")
            for group in schedule.groups:
                rows = by_group.get(group.id, [])
                new_total = sum(
                    (row.amount or Decimal("0"))
                    for row in rows
                    if row.extraction_outcome == "EXTRACTED"
                )
                contributes = group_json.get(group.source_key, {}).get(
                    "contributes_to_schedule", True
                )
                if contributes:
                    delta += new_total - (group.extracted_total or Decimal("0"))
                group.extracted_total = new_total
                group.difference = (
                    group.source_total - new_total if group.source_total is not None else None
                )
                open_rows = any(
                    row.extraction_outcome not in {"EXTRACTED", "EXPLICITLY_IGNORED_BY_OWNER"}
                    for row in rows
                )
                group.reconciliation_status = (
                    "COMPLETE"
                    if not open_rows
                    and (group.difference is None or abs(group.difference) <= tolerance)
                    else "NEEDS_REVIEW"
                )
                group_discrepancies += (
                    group.reconciliation_status != "COMPLETE" and group.source_total is not None
                )
                if group.source_key in group_json:
                    group_json[group.source_key].update(
                        extracted_total=str(group.extracted_total),
                        difference=None if group.difference is None else str(group.difference),
                        reconciliation_status=group.reconciliation_status,
                    )
            schedule.extracted_total = (schedule.extracted_total or Decimal("0")) + delta
            schedule.difference = (
                schedule.source_total - schedule.extracted_total
                if schedule.source_total is not None
                else None
            )
            schedule.reconciliation_status = (
                "COMPLETE"
                if all(group.reconciliation_status == "COMPLETE" for group in schedule.groups)
                and (schedule.difference is None or abs(schedule.difference) <= tolerance)
                else "NEEDS_REVIEW"
            )
            schedule_discrepancies += bool(
                schedule.source_total is not None
                and schedule.difference is not None
                and abs(schedule.difference) > tolerance
            )
            if schedule.source_key in stored_schedules:
                stored_schedules[schedule.source_key].update(
                    extracted_total=str(schedule.extracted_total),
                    difference=None if schedule.difference is None else str(schedule.difference),
                    reconciliation_status=schedule.reconciliation_status,
                )
        contract = dict(stored.get("contract_value_reconciliation") or {})
        contract_discrepancies = int(contract.get("discrepancies") or 0)
        stored["schedules"] = list(stored.get("schedules", []) or [])
        stored["total_discrepancies"] = (
            group_discrepancies + schedule_discrepancies + contract_discrepancies
        )
        stored["discrepancy_details"] = [
            item
            for item in (stored.get("discrepancy_details") or [])
            if item.get("kind") == "CONTRACT_VALUE"
        ]
        for schedule in stored["schedules"]:
            if schedule.get("reconciliation_status") != "COMPLETE":
                stored["discrepancy_details"].insert(
                    0, RailwayLoaImportService._schedule_detail(schedule)
                )
        record.boq_reconciliation = stored

    @staticmethod
    def _schedule_detail(schedule: dict) -> dict:
        def rupees(value) -> str:
            return "not found" if value is None else f"₹{Decimal(str(value)):,.2f}"

        name = f"Schedule {schedule.get('title_normalized') or schedule.get('title_raw')}"
        source, extracted = schedule.get("source_total"), schedule.get("extracted_total")
        return {
            "kind": "SCHEDULE_TOTAL",
            "title": f"{name}: total does not match its items",
            "message": f"The LOA prints {rupees(source)} for {name}, but the verified items add "
            f"up to {rupees(extracted)}. Rows still marked 'Needs review' are not counted.",
            "expected": source,
            "found": extracted,
            "difference": schedule.get("difference"),
            "how_to_fix": "Correct or confirm the rows marked 'Needs review' in this schedule; "
            "the totals are re-checked each time you save the draft.",
        }

    @staticmethod
    def _refresh_reconciliation(record: RailwayLoaImport) -> None:
        reconciliation = dict(record.boq_reconciliation or {})
        extracted = sum(line.extraction_outcome == "EXTRACTED" for line in record.lines)
        ignored = sum(
            line.extraction_outcome == "EXPLICITLY_IGNORED_BY_OWNER" for line in record.lines
        )
        unresolved = len(record.lines) - extracted - ignored
        reconciliation.update(
            {
                "source_rows_detected": len(record.lines),
                "extracted_successfully": extracted,
                "needs_review": unresolved,
                "explicitly_ignored": ignored,
                "complete": (
                    reconciliation.get("document_coverage_status") == "COMPLETE"
                    and unresolved == 0
                    and reconciliation.get("total_discrepancies", 0) == 0
                ),
            }
        )
        record.boq_reconciliation = reconciliation

    async def approve(
        self, import_id: UUID, payload: LoaImportApproval, actor_id: UUID
    ) -> RailwayLoaImport:
        record = await self.repository.get(import_id, lock=True)
        if record is None:
            raise AppError(404, "loa_import_not_found", "Railway LOA import does not exist.")
        if record.status == "APPROVED":
            return record
        if record.status == "CANCELLED":
            raise AppError(
                409, "loa_import_cancelled", "A cancelled LOA import cannot be approved."
            )
        if record.duplicate_candidates and not payload.confirm_duplicate:
            raise AppError(
                409,
                "possible_duplicate_loa",
                "Possible existing LOA found. Confirm after owner review.",
            )
        contract_service = ContractService(ContractRepository(self.repository.session))
        await self._ensure_railway_masters(record, actor_id)
        project_id = record.project_id
        if project_id is not None and payload.new_project:
            raise AppError(
                422,
                "project_already_chosen",
                "An existing project was already saved for this import. Clear it to create "
                "a new project instead.",
            )
        if project_id is None and payload.new_project:
            payload.new_project.railway_zone_id = (
                payload.new_project.railway_zone_id or record.railway_zone_id
            )
            payload.new_project.railway_division_id = (
                payload.new_project.railway_division_id or record.railway_division_id
            )
            payload.new_project.customer_party_id = (
                payload.new_project.customer_party_id or record.issuing_party_id
            )
            project = await contract_service.create_project(payload.new_project, actor_id)
            project_id = project.id
            record.project_id = project.id
            self.repository.audit(
                actor_id,
                "create_project_from_import",
                record.id,
                None,
                {"project_id": str(project.id)},
            )
        if not project_id:
            raise AppError(
                422,
                "project_required",
                "Select an existing Project or provide a reviewed new Project.",
            )
        if not self._ready(record):
            raise AppError(
                422, "loa_import_unresolved", "Mandatory LOA or BOQ fields still need review."
            )
        await self._ensure_authorities(record, actor_id)
        bill_to_id, consignee_id = await self._loa_authorities(record)
        loa = await contract_service.create_loa(
            LoaCreate(
                project_id=project_id,
                loa_number=record.loa_number,
                loa_date=record.loa_date,
                issuing_party_id=record.issuing_party_id,
                railway_division_id=record.railway_division_id,
                bill_to_authority_id=bill_to_id,
                consignee_authority_id=consignee_id,
                customer_reference=(record.tender_reference or "")[:255] or None,
                description=record.work_description,
                original_contract_value=record.contract_value,
                completion_date=record.completion_date,
                remarks=f"Completion period: {record.completion_period}"
                if record.completion_period
                else None,
                status="ACTIVE",
            ),
            actor_id,
        )
        schedule_by_group = {
            group.id: schedule.title_normalized
            for schedule in getattr(record, "schedules", [])
            for group in getattr(schedule, "groups", [])
        }
        included = [
            line
            for line in record.lines
            if line.extraction_outcome != "EXPLICITLY_IGNORED_BY_OWNER"
        ]
        group_sequence = {
            group.id: group.sequence
            for schedule in getattr(record, "schedules", [])
            for group in getattr(schedule, "groups", [])
        }
        item_numbers = self._assign_item_numbers(included, schedule_by_group, group_sequence)
        for line in record.lines:
            if line.extraction_outcome == "EXPLICITLY_IGNORED_BY_OWNER":
                continue
            if not line.source_serial:
                raise AppError(
                    422,
                    "loa_item_serial_required",
                    "Every registered contractual item requires an owner-confirmed Sn. No.",
                )
            await contract_service.create_item(
                loa.id,
                LoaItemCreate(
                    item_number=item_numbers[line.id],
                    product_id=line.product_id,
                    description=line.description,
                    hsn_code_id=line.hsn_code_id,
                    unit_id=line.unit_id,
                    unit_text=line.unit_text,
                    original_approved_quantity=line.quantity,
                    contractual_rate=line.rate,
                    remarks=line.remarks,
                    source_page=line.source_page,
                    source_serial=line.source_serial,
                    source_raw_text=line.source_raw_text,
                ),
                actor_id,
            )
        record.loa_id = loa.id
        record.status = "APPROVED"
        record.approved_at = datetime.now(UTC)
        record.approved_by_user_id = actor_id
        await self.repository.save(record)
        self.repository.audit(
            actor_id,
            "approve_create_loa",
            record.id,
            None,
            {"loa_id": str(loa.id), "boq_lines": len(record.lines)},
        )
        return await self.get(record.id)

    async def cancel(self, import_id: UUID, actor_id: UUID) -> RailwayLoaImport:
        record = await self.get(import_id)
        if record.status == "APPROVED":
            raise AppError(409, "loa_import_locked", "An approved import cannot be cancelled.")
        old = record.status
        record.status = "CANCELLED"
        await self.repository.save(record)
        self.repository.audit(
            actor_id, "cancel", record.id, {"status": old}, {"status": "CANCELLED"}
        )
        return await self.get(record.id)
