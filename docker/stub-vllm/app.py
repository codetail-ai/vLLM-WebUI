import asyncio
import json
import os
import time

from fastapi import FastAPI
from fastapi.responses import JSONResponse, StreamingResponse

MODEL_ID = os.environ.get("STUB_MODEL_ID", "stub-model")
STARTUP_DELAY = float(os.environ.get("STUB_STARTUP_DELAY", "0"))
_STARTED_AT = time.time()
REPLY_WORDS = ["Hello", " from", " the", " stub", " model."]

app = FastAPI(title="stub-vllm")


@app.get("/health")
def health():
    if time.time() - _STARTED_AT < STARTUP_DELAY:
        return JSONResponse(status_code=503, content={"status": "starting"})
    return {}


@app.get("/v1/models")
def models() -> dict:
    return {
        "object": "list",
        "data": [
            {"id": MODEL_ID, "object": "model", "created": int(time.time()), "owned_by": "stub"}
        ],
    }


@app.post("/v1/chat/completions")
async def chat_completions(payload: dict):
    if payload.get("stream"):
        include_usage = bool((payload.get("stream_options") or {}).get("include_usage"))
        return StreamingResponse(
            _stream_chunks(include_usage), media_type="text/event-stream"
        )
    content = "".join(REPLY_WORDS)
    return {
        "id": "chatcmpl-stub",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": MODEL_ID,
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": 8,
            "completion_tokens": len(REPLY_WORDS),
            "total_tokens": 8 + len(REPLY_WORDS),
        },
    }


async def _stream_chunks(include_usage: bool = False):
    created = int(time.time())
    for word in REPLY_WORDS:
        chunk = {
            "id": "chatcmpl-stub",
            "object": "chat.completion.chunk",
            "created": created,
            "model": MODEL_ID,
            "choices": [{"index": 0, "delta": {"content": word}, "finish_reason": None}],
        }
        yield f"data: {json.dumps(chunk)}\n\n"
        await asyncio.sleep(0.05)
    final = {
        "id": "chatcmpl-stub",
        "object": "chat.completion.chunk",
        "created": created,
        "model": MODEL_ID,
        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
    }
    yield f"data: {json.dumps(final)}\n\n"
    if include_usage:
        usage_chunk = {
            "id": "chatcmpl-stub",
            "object": "chat.completion.chunk",
            "created": created,
            "model": MODEL_ID,
            "choices": [],
            "usage": {
                "prompt_tokens": 8,
                "completion_tokens": len(REPLY_WORDS),
                "total_tokens": 8 + len(REPLY_WORDS),
            },
        }
        yield f"data: {json.dumps(usage_chunk)}\n\n"
    yield "data: [DONE]\n\n"
