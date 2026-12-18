import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncEngine

from app.auth.dependencies import get_current_user, require_roles
from app.core.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from app.db.session import engine


def test_database_configuration_initializes_an_async_engine() -> None:
    assert isinstance(engine, AsyncEngine)
    assert engine.url.drivername == "postgresql+asyncpg"


def test_authentication_foundation_loads_and_handles_passwords_and_tokens() -> None:
    password_hash = hash_password("test-password")
    assert verify_password("test-password", password_hash)
    token = create_access_token("00000000-0000-0000-0000-000000000001")
    assert decode_access_token(token)["sub"] == "00000000-0000-0000-0000-000000000001"
    assert callable(get_current_user)
    assert callable(require_roles("SUPER-ADMIN"))


@pytest.mark.asyncio
async def test_unexpected_errors_return_readable_json_with_cors_headers(client: AsyncClient):
    """BUG-079: a crash must not leave the browser with a bare 'Failed to fetch'."""
    from fastapi import APIRouter

    from app.main import app

    router = APIRouter()

    @router.get("/__boom")
    async def boom():
        raise RuntimeError("secret internal detail")

    app.include_router(router)
    from httpx import ASGITransport

    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as raw:
        response = await raw.get("/__boom", headers={"Origin": "http://127.0.0.1:5173"})
    assert response.status_code == 500
    body = response.json()["error"]
    assert body["code"] == "internal_error"
    assert "secret internal detail" not in response.text
    assert response.headers.get("access-control-allow-origin") == "http://127.0.0.1:5173"
