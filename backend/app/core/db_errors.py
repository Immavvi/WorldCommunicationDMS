"""Turns database integrity failures into clear 409/422 answers instead of a 500 error."""

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError, IntegrityError

UNIQUE, FOREIGN_KEY, NOT_NULL, CHECK, TOO_LONG = "23505", "23503", "23502", "23514", "22001"


def _sqlstate(error) -> str | None:
    original = getattr(error, "orig", None)
    for candidate in (original, getattr(original, "__cause__", None)):
        state = getattr(candidate, "sqlstate", None) or getattr(candidate, "pgcode", None)
        if state:
            return str(state)
    text = str(original).lower()
    if "unique constraint" in text or "duplicate key" in text:
        return UNIQUE
    if "foreign key" in text:
        return FOREIGN_KEY
    if "not null" in text:
        return NOT_NULL
    if "check constraint" in text:
        return CHECK
    if "too long" in text or "value too long" in text:
        return TOO_LONG
    return None


def classify(error) -> tuple[int, str, str]:
    """(http status, code, message) for a database error."""
    state = _sqlstate(error)
    if state == UNIQUE:
        return (
            409,
            "duplicate_record",
            "A record with the same code, number or reference already exists.",
        )
    if state == FOREIGN_KEY:
        return (
            422,
            "invalid_reference",
            "A selected record does not exist, or this record is still in use elsewhere.",
        )
    if state == NOT_NULL:
        return 422, "missing_value", "A required value is missing."
    if state == TOO_LONG:
        return 422, "value_too_long", "A value is longer than the allowed length."
    return 422, "invalid_value", "A value was not accepted. Please check the entries and retry."


async def database_error_handler(_: Request, exc: IntegrityError | DataError) -> JSONResponse:
    status, code, message = classify(exc)
    return JSONResponse(
        status_code=status, content={"error": {"code": code, "message": message, "details": None}}
    )
