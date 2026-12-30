import re
from decimal import Decimal


def indian_number(value, places=2):
    number = f"{abs(Decimal(value)):.{places}f}"
    whole, fraction = number.split(".")
    grouped = whole[-3:]
    remaining = whole[:-3]
    while remaining:
        grouped = f"{remaining[-2:]},{grouped}"
        remaining = remaining[:-2]
    sign = "-" if Decimal(value) < 0 else ""
    return f"{sign}{grouped}.{fraction}"


def quantity_text(value, max_places=3):
    """Quantity without padding zeros: 9 -> '9', 72.49 -> '72.49', up to three decimals."""
    number = Decimal(str(value)).quantize(Decimal(1).scaleb(-max_places))
    text = indian_number(number, max_places).rstrip("0").rstrip(".")
    return text or "0"


def currency(value):
    return f"INR {indian_number(value)}"


def address_text(value):
    if not value:
        return "-"
    parts = [
        value.get("label"),
        value.get("address_line_1"),
        value.get("address_line_2"),
        value.get("city"),
        value.get("district"),
        value.get("state"),
        value.get("postal_code"),
        value.get("country"),
    ]
    return ", ".join(str(part) for part in parts if part)


BOLD_LABELS = re.compile(
    r"(^|\|\s+)(TO|ADDRESS|GSTIN|STATE|CONTACT PERSON|EMAIL|PHONE):", re.MULTILINE
)


def bold_label_parts(value):
    """Split text into (piece, is_bold) so the BILL TO labels (TO:, ADDRESS:, ...) can be bold."""
    text, parts, last = str(value), [], 0
    for match in BOLD_LABELS.finditer(text):
        start = match.start(2)
        if start > last:
            parts.append((text[last:start], False))
        parts.append((match.group(2) + ":", True))
        last = match.end()
    if last < len(text):
        parts.append((text[last:], False))
    return parts


def party_text(value):
    if not value:
        return "-"
    name = value.get("legal_name") or value.get("registered_name") or value.get("name") or "-"
    details = [value.get("gstin"), value.get("email"), value.get("phone")]
    return "\n".join([str(name), *(str(detail) for detail in details if detail)])


def safe_filename(identifier, extension):
    safe = "".join(
        character if character.isalnum() or character in "-_" else "-" for character in identifier
    )
    return f"{safe.strip('-') or 'document'}.{extension}"


# Statuses that must be visibly marked on a printed/exported copy (BUG-007). A live, issued
# document (ISSUED, DISPATCHED, ...) carries no mark.
_STATUS_MARKS = {
    "DRAFT": "DRAFT",
    "SUBMITTED": "NOT APPROVED",
    "UNDER_REVIEW": "NOT APPROVED",
    "APPROVED": "NOT YET ISSUED",
    "READY": "NOT YET DISPATCHED",
    "REJECTED": "REJECTED",
    "CANCELLED": "CANCELLED",
    "VOID": "VOID",
}


def status_mark(status):
    """Text to stamp on a document in this status, or None when none is needed."""
    return _STATUS_MARKS.get(str(status or "").upper())


_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def sanitized(value):
    """Strip control characters (which break Excel and PDF text) from every string in a document."""
    import dataclasses

    if isinstance(value, str):
        return _CONTROL.sub("", value)
    if isinstance(value, list):
        return [sanitized(item) for item in value]
    if isinstance(value, tuple):
        return tuple(sanitized(item) for item in value)
    if isinstance(value, dict):
        return {key: sanitized(item) for key, item in value.items()}
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return dataclasses.replace(
            value,
            **{f.name: sanitized(getattr(value, f.name)) for f in dataclasses.fields(value)},
        )
    return value
