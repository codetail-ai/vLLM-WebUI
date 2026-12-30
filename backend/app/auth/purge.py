import asyncio
import logging

from sqlalchemy.orm import Session, sessionmaker

from app.auth import service

logger = logging.getLogger(__name__)

PURGE_INTERVAL_SECONDS = 3600


def _purge(session_factory: sessionmaker[Session]) -> None:
    with session_factory() as db:
        service.purge_expired_sessions(db)


async def purge_loop(
    session_factory: sessionmaker[Session], interval_seconds: float = PURGE_INTERVAL_SECONDS
) -> None:
    while True:
        try:
            await asyncio.to_thread(_purge, session_factory)
        except Exception:  # noqa: BLE001
            logger.exception("purge expired sessions failed")
        await asyncio.sleep(interval_seconds)
