"""BUG-002: a change must be committed before the client is told it succeeded."""

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.db import session as session_module


class FailingSession:
    async def commit(self):
        raise RuntimeError("database unavailable at commit")

    async def rollback(self):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


@pytest.mark.asyncio
async def test_failed_commit_is_reported_not_returned_as_success(monkeypatch):
    monkeypatch.setattr(session_module, "AsyncSessionLocal", lambda: FailingSession())
    app = FastAPI()

    @app.post("/write")
    async def write(_=session_module.DB_SESSION):
        return {"saved": True}

    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post("/write")
    assert response.status_code == 500


def test_every_route_session_dependency_commits_before_the_reply():
    import pathlib

    offenders = [
        str(path)
        for path in pathlib.Path("app").rglob("*.py")
        if path.name != "session.py" and "Depends(get_db_session)" in path.read_text()
    ]
    assert offenders == []
