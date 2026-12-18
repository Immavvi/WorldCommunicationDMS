from collections.abc import AsyncGenerator

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings

engine = create_async_engine(get_settings().database_url, pool_pre_ping=True)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db_session() -> AsyncGenerator[AsyncSession]:
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


# Route handlers must use this, not a bare Depends(get_db_session): with the default "request"
# scope FastAPI commits only after the response has been sent, so a failed commit would be
# reported to the user as success. "function" scope commits before the reply goes out.
DB_SESSION = Depends(get_db_session, scope="function")
