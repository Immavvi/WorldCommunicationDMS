import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import DataError, IntegrityError

from app.core.db_errors import classify


class Pg(Exception):
    def __init__(self, sqlstate):
        super().__init__("db error")
        self.sqlstate = sqlstate


@pytest.mark.parametrize(
    ("sqlstate", "status", "code"),
    [
        ("23505", 409, "duplicate_record"),
        ("23503", 422, "invalid_reference"),
        ("23502", 422, "missing_value"),
        ("22001", 422, "value_too_long"),
        ("23514", 422, "invalid_value"),
    ],
)
def test_database_errors_get_a_clear_status_and_code(sqlstate, status, code):
    error = IntegrityError("insert", {}, Pg(sqlstate))
    assert classify(error)[:2] == (status, code)


@pytest.mark.asyncio
async def test_unhandled_integrity_error_in_a_route_returns_409_not_500():
    from fastapi import FastAPI

    from app.core.db_errors import database_error_handler

    app = FastAPI()
    app.add_exception_handler(IntegrityError, database_error_handler)
    app.add_exception_handler(DataError, database_error_handler)

    @app.post("/boom")
    async def boom():
        raise IntegrityError("insert", {}, Pg("23505"))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as client:
        response = await client.post("/boom")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "duplicate_record"
