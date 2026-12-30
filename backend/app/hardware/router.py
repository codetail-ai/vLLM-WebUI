import asyncio

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.config import get_settings
from app.hardware import poller
from app.hardware.service import HardwareInfo, detect_hardware

router = APIRouter()


@router.get("/api/hardware")
def get_hardware() -> HardwareInfo:
    return detect_hardware(get_settings())


@router.get("/api/hardware/stream")
async def stream_hardware() -> StreamingResponse:
    queue = poller.register()
    try:
        initial = poller.latest() or await asyncio.to_thread(
            detect_hardware, get_settings()
        )
    except BaseException:
        poller.unregister(queue)
        raise
    return StreamingResponse(
        poller.subscribe(queue, initial), media_type="text/event-stream"
    )
