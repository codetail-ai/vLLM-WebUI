import asyncio
import time

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.auth import purge
from app.db.base import Base
from app.db.models import AuthSession


def test_purge_loop_purges_immediately_and_survives_errors(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    factory = sessionmaker(bind=engine)

    async def _run() -> int:
        task = asyncio.create_task(purge.purge_loop(factory, interval_seconds=0.01))
        await asyncio.sleep(0.05)
        assert not task.done()
        Base.metadata.create_all(engine)
        with factory() as db:
            db.add(AuthSession(token_hash="old", expires_at=int(time.time()) - 1))
            db.commit()
        for _ in range(100):
            await asyncio.sleep(0.01)
            with factory() as db:
                if db.query(AuthSession).count() == 0:
                    break
        task.cancel()
        with factory() as db:
            return db.query(AuthSession).count()

    assert asyncio.run(_run()) == 0
