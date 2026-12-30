import asyncio
import json
from collections.abc import AsyncGenerator
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import i18n_keys
from app.db.models import Deployment
from app.db.session import get_db
from app.deployments import docker_ops
from app.deployments.statuses import DeploymentStatus
from app.models import crypto

router = APIRouter(prefix="/api/playground")

CONNECT_TIMEOUT_SECONDS = 5.0

INTERRUPTED_EVENT = b'data: {"error": {"key": "playground.stream_interrupted"}}\n\n'


class TextPart(BaseModel):
    type: Literal["text"]
    text: str


class ImageUrl(BaseModel):
    url: str = Field(pattern=r"^data:image/(png|jpeg|webp);base64,")


class ImagePart(BaseModel):
    type: Literal["image_url"]
    image_url: ImageUrl


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str | list[Annotated[TextPart | ImagePart, Field(discriminator="type")]]


class ChatBody(BaseModel):
    deployment_id: str
    messages: list[ChatMessage]
    temperature: float | None = Field(default=None, ge=0, le=2)
    top_p: float | None = Field(default=None, gt=0, le=1)
    max_tokens: int | None = Field(default=None, ge=1)
    stream: bool = True


def _upstream_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=httpx.Timeout(CONNECT_TIMEOUT_SECONDS, read=None))


async def _container_ip(container_id: str) -> str:
    try:
        cli = await asyncio.to_thread(docker_ops.make_client)
        return await asyncio.to_thread(docker_ops.container_ip, cli, container_id)
    except Exception:
        return ""


def _upstream_reason(raw: bytes) -> str | None:
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    error = data.get("error")
    for message in (error.get("message") if isinstance(error, dict) else None, data.get("message")):
        if isinstance(message, str) and message:
            return message[:500]
    return None


async def _forward(
    client: httpx.AsyncClient, upstream: httpx.Response
) -> AsyncGenerator[bytes, None]:
    try:
        async for chunk in upstream.aiter_raw():
            yield chunk
    except httpx.HTTPError:
        yield INTERRUPTED_EVENT
    finally:
        await upstream.aclose()
        await client.aclose()


@router.post("/chat")
async def chat(body: ChatBody, db: Session = Depends(get_db)) -> Response:
    row = db.get(Deployment, body.deployment_id)
    if row is None:
        raise HTTPException(status_code=404, detail=i18n_keys.DEPLOYMENTS_NOT_FOUND)
    if row.status != DeploymentStatus.RUNNING or not row.container_id:
        raise HTTPException(status_code=409, detail=i18n_keys.PLAYGROUND_DEPLOYMENT_NOT_RUNNING)
    api_key = crypto.decrypt_token(db, row.api_key_encrypted)
    ip = await _container_ip(row.container_id)
    if not ip:
        raise HTTPException(status_code=502, detail=i18n_keys.PLAYGROUND_UPSTREAM_UNREACHABLE)

    client = _upstream_client()
    request = client.build_request(
        "POST",
        f"http://{ip}:{docker_ops.CONTAINER_PORT}/v1/chat/completions",
        json={
            "model": row.served_model_name,
            "messages": [m.model_dump(exclude_none=True) for m in body.messages],
            **body.model_dump(
                include={"temperature", "top_p", "max_tokens"}, exclude_none=True
            ),
            "stream": body.stream,
            **({"stream_options": {"include_usage": True}} if body.stream else {}),
        },
        headers={"Authorization": f"Bearer {api_key}"},
    )
    try:
        upstream = await client.send(request, stream=True)
        if upstream.status_code >= 400 or not body.stream:
            raw = await upstream.aread()
    except httpx.HTTPError:
        await client.aclose()
        raise HTTPException(
            status_code=502, detail=i18n_keys.PLAYGROUND_UPSTREAM_UNREACHABLE
        ) from None
    if upstream.status_code >= 400 or not body.stream:
        await upstream.aclose()
        await client.aclose()
        if upstream.status_code >= 400:
            return JSONResponse(
                status_code=upstream.status_code,
                content={
                    "detail": i18n_keys.PLAYGROUND_UPSTREAM_REJECTED,
                    "upstream_message": _upstream_reason(raw),
                },
            )
        return Response(content=raw, status_code=200, media_type="application/json")
    return StreamingResponse(
        _forward(client, upstream),
        status_code=upstream.status_code,
        media_type="text/event-stream",
    )
