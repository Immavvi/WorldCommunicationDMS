"""Bulk load of the Product Catalogue (Make > Type > Category > Model) from a spreadsheet.

Rows are matched against existing masters, so re-uploading the same file never duplicates
anything. Records are created through MasterDataService so validation and audit are shared.
"""

import csv
import io
import re
from datetime import date
from decimal import Decimal, InvalidOperation
from uuid import UUID

from openpyxl import Workbook, load_workbook
from sqlalchemy import select

from app.core.errors import AppError
from app.models.master_data import (
    HsnCode,
    OemProfile,
    Party,
    ProductCategory,
    ProductModel,
)
from app.schemas.master_data import MasterDataWrite
from app.services.master_data_service import MasterDataService

COLUMNS = ["Make", "Type", "Category", "Model", "Description", "HSN", "Price"]
MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 5000
SAMPLE = [
    [
        "TP-Link",
        "Managed Switch",
        "8-Port",
        "SG3210",
        "Omada 8-Port Gigabit Switch",
        "85176290",
        "",
    ],
    ["TP-Link", "Access Point", "Wi-Fi 6", "EAP610", "AX1800 Ceiling Mount Access Point", "", ""],
]


def template_bytes() -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = "Catalogue"
    sheet.append(COLUMNS)
    for row in SAMPLE:
        sheet.append(row)
    notes = book.create_sheet("Instructions")
    for line in (
        "One row per model. Make, Type and Model are required.",
        "Category is the variant within a type (for example 8-Port or Wi-Fi 6); optional.",
        "HSN is optional and is set once per category. Price is optional and is recorded",
        "as the model's price from today. Re-uploading the same file does not duplicate rows.",
        "Delete the two sample rows before uploading your own data.",
    ):
        notes.append([line])
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def _clean(value) -> str:
    return " ".join(str(value).split()) if value is not None else ""


def _read_rows(filename: str, content: bytes) -> list[dict[str, str]]:
    name = filename.lower()
    if len(content) > MAX_BYTES:
        raise AppError(413, "catalogue_file_too_large", "The file exceeds the 5 MB limit.")
    if name.endswith(".xlsx"):
        try:
            sheet = load_workbook(io.BytesIO(content), read_only=True, data_only=True).worksheets[0]
        except Exception as error:  # noqa: BLE001 - any parse failure is a bad upload
            raise AppError(
                422, "catalogue_file_invalid", "The Excel file cannot be read."
            ) from error
        grid = [list(row) for row in sheet.iter_rows(values_only=True)]
    elif name.endswith(".csv"):
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError as error:
            raise AppError(422, "catalogue_file_invalid", "The CSV file must be UTF-8.") from error
        grid = list(csv.reader(io.StringIO(text)))
    else:
        raise AppError(422, "catalogue_file_type", "Upload an .xlsx or .csv file.")
    if not grid:
        raise AppError(422, "catalogue_file_empty", "The file has no rows.")
    header = [_clean(cell).lower() for cell in grid[0]]
    missing = [c for c in ("make", "type", "model") if c not in header]
    if missing:
        raise AppError(
            422,
            "catalogue_columns_missing",
            f"Missing column(s): {', '.join(missing)}. Download the template for the layout.",
        )
    rows = []
    for number, cells in enumerate(grid[1:], start=2):
        record = {h: _clean(cells[i]) if i < len(cells) else "" for i, h in enumerate(header) if h}
        if any(record.values()):
            record["_row"] = str(number)
            rows.append(record)
    if len(rows) > MAX_ROWS:
        raise AppError(422, "catalogue_too_many_rows", f"At most {MAX_ROWS} rows per upload.")
    return rows


def _slug(text: str, limit: int) -> str:
    return re.sub(r"[^A-Z0-9]+", "-", text.upper()).strip("-")[:limit] or "ITEM"


class CatalogueImportService:
    def __init__(self, master: MasterDataService) -> None:
        self.master = master
        self.session = master.repository.session

    async def run(self, filename: str, content: bytes, actor_id: UUID, apply: bool) -> dict:
        rows = _read_rows(filename, content)
        session = self.session
        parties = {
            (p.trade_name or p.legal_name).lower(): p for p in await session.scalars(select(Party))
        }
        parties.update({p.legal_name.lower(): p for p in parties.copy().values()})
        profiles = {o.party_id: o for o in await session.scalars(select(OemProfile))}
        categories = {c.name.lower(): c for c in await session.scalars(select(ProductCategory))}
        hsns = {h.code: h for h in await session.scalars(select(HsnCode))}
        models = {
            (m.oem_profile_id, m.model_number.lower()): m
            for m in await session.scalars(select(ProductModel))
        }
        codes = {c.code.lower() for c in categories.values()}
        party_codes = {p.code.lower() for p in parties.values()}
        prices = await self.master.repository.current_model_prices(date.today())
        make_ids: dict[str, object] = {}  # lower name -> OemProfile.id or a placeholder
        cat_ids: dict[str, object] = {}
        cat_hsn: dict[str, object] = {}
        seen: set[tuple[str, str]] = set()
        results, counts = [], {"create": 0, "exists": 0, "update": 0, "error": 0}

        async def make_for(name: str):
            key = name.lower()
            if key in make_ids:
                return make_ids[key]
            party = parties.get(key)
            if party is None:
                base = _slug(name, 24)
                code, n = base, 1
                while code.lower() in party_codes:
                    n += 1
                    code = f"{base[:24]}-{n}"
                party_codes.add(code.lower())
                if apply:
                    created = await self.master.create(
                        "parties",
                        MasterDataWrite(code=code, legal_name=name, trade_name=name, roles=["OEM"]),
                        actor_id,
                    )
                    party = await session.get(Party, UUID(str(created.id)))
                    parties[key] = party
                else:
                    make_ids[key] = f"new:{key}"
                    return make_ids[key]
            profile = profiles.get(party.id)
            if profile is None:
                if apply:
                    created = await self.master.create(
                        "oem-profiles", MasterDataWrite(party_id=party.id), actor_id
                    )
                    profile = await session.get(OemProfile, UUID(str(created.id)))
                    profiles[party.id] = profile
                else:
                    make_ids[key] = f"new:{key}"
                    return make_ids[key]
            make_ids[key] = profile.id
            return profile.id

        for row in rows:
            make, kind, variant = row.get("make", ""), row.get("type", ""), row.get("category", "")
            model_no, description = row.get("model", ""), row.get("description", "")
            hsn, price_text = row.get("hsn", ""), row.get("price", "")
            entry = {"row": int(row["_row"]), "make": make, "category": "", "model": model_no}
            problem = None
            if not (make and kind and model_no):
                problem = "Make, Type and Model are required."
            price = None
            if not problem and price_text:
                try:
                    price = Decimal(price_text.replace(",", ""))
                    if price < 0:
                        raise InvalidOperation
                except InvalidOperation:
                    problem = f"Price '{price_text}' is not a valid amount."
            if not problem and hsn and not re.fullmatch(r"\d{4,8}", hsn):
                problem = f"HSN '{hsn}' must be 4 to 8 digits."
            if not problem and (make.lower(), model_no.lower()) in seen:
                problem = "Duplicate of an earlier row in this file."
            if problem:
                entry.update(action="error", message=problem)
                counts["error"] += 1
                results.append(entry)
                continue
            seen.add((make.lower(), model_no.lower()))
            cat_name = f"{kind} – {variant}" if variant else kind
            entry["category"] = cat_name
            notes = []
            make_id = await make_for(make)
            ckey = cat_name.lower()
            category = categories.get(ckey)
            if category is None and ckey not in cat_ids:
                base = _slug(cat_name, 26)
                code, n = base, 1
                while code.lower() in codes:
                    n += 1
                    code = f"{base[:26]}-{n}"
                codes.add(code.lower())
                if apply:
                    created = await self.master.create(
                        "product-categories", MasterDataWrite(code=code, name=cat_name), actor_id
                    )
                    category = await session.get(ProductCategory, UUID(str(created.id)))
                    categories[ckey] = category
                cat_ids[ckey] = category.id if category else f"new:{ckey}"
                notes.append("new category")
            category_id = category.id if category else cat_ids[ckey]
            if hsn:
                current = category.hsn_code_id if category else cat_hsn.get(ckey)
                if (
                    current is None
                    and category is not None
                    or (category is None and ckey not in cat_hsn)
                ):
                    code_row = hsns.get(hsn)
                    if code_row is None and apply:
                        created = await self.master.create(
                            "hsn-codes",
                            MasterDataWrite(code=hsn, description=f"HSN {hsn}"),
                            actor_id,
                        )
                        code_row = await session.get(HsnCode, UUID(str(created.id)))
                        hsns[hsn] = code_row
                    cat_hsn[ckey] = code_row.id if code_row else f"new:{hsn}"
                    if apply and category is not None:
                        await self.master.update(
                            "product-categories",
                            category.id,
                            MasterDataWrite(hsn_code_id=code_row.id),
                            actor_id,
                        )
                    notes.append(f"HSN {hsn} set for the category")
                else:
                    notes.append("category already has an HSN; kept")
            model = models.get((make_id, model_no.lower())) if isinstance(make_id, UUID) else None
            action = "exists"
            if model is None:
                action = "create"
                if apply:
                    created = await self.master.create(
                        "product-models",
                        MasterDataWrite(
                            oem_profile_id=make_id,
                            category_id=category_id,
                            model_number=model_no,
                            name=description or None,
                        ),
                        actor_id,
                    )
                    model = await session.get(ProductModel, UUID(str(created.id)))
                    models[(make_id, model_no.lower())] = model
            elif model.category_id is None and apply:
                await self.master.update(
                    "product-models", model.id, MasterDataWrite(category_id=category_id), actor_id
                )
                notes.append("category filled in")
            if price is not None:
                old = (
                    prices.get(model.id).price if model is not None and model.id in prices else None
                )
                if old != price:
                    if apply and model is not None:
                        if await self.master.repository.price_on(model.id, date.today()):
                            notes.append("price already set today; kept")
                        else:
                            await self.master.change_model_price(
                                model.id, price, date.today(), "Catalogue import", actor_id
                            )
                    if action == "exists":
                        action = "update"
                    notes.append(f"price {price:,.2f}")
            counts[action] += 1
            entry.update(action=action, message="; ".join(notes))
            results.append(entry)

        if apply and counts["error"]:
            raise AppError(
                422, "catalogue_import_has_errors", "Fix the rows with errors, then upload again."
            )
        return {"applied": apply, "counts": counts, "rows": results}
