import asyncio
import threading
import time

from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.deployments import docker_ops, reconcile, supervisor

RECONNECT_DELAY_SECONDS = 5.0


async def _handle_die(event: dict) -> None:
    attrs = event.get("Actor", {}).get("Attributes", {})
    deployment_id = attrs.get(docker_ops.LABEL_DEPLOYMENT)
    if not deployment_id:
        return
    try:
        exit_code = int(attrs.get("exitCode", -1))
    except ValueError:
        exit_code = -1
    sup = supervisor.get(deployment_id)
    if sup is None:
        return
    container_id = event.get("Actor", {}).get("ID", "")
    sup.send(supervisor.DieEvent(container_id, exit_code))


async def _consume_events(cli, settings: Settings, since: float | None = None) -> None:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()

    def _reader() -> None:
        try:
            for event in docker_ops.iter_die_events(cli, settings, since=since):
                loop.call_soon_threadsafe(queue.put_nowait, event)
        except Exception:  # noqa: BLE001
            pass
        finally:
            loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=_reader, daemon=True).start()
    while (event := await queue.get()) is not None:
        await _handle_die(event)


async def watch(
    session_factory: sessionmaker, settings: Settings, since: float | None = None,
    reconciled: bool = True,
) -> None:
    while True:
        try:
            cli = await asyncio.to_thread(docker_ops.make_client)
            if not reconciled:
                since = time.time()
                await reconcile.reconcile(session_factory, settings)
            reconciled = False
            await _consume_events(cli, settings, since=since)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            reconciled = False
        await asyncio.sleep(RECONNECT_DELAY_SECONDS)
