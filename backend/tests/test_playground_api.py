import asyncio
import json
import time
import uuid

import httpx
from conftest import login
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.models import Deployment, Download
from app.deployments import service
from app.deployments.statuses import DeploymentStatus
from app.models import crypto
from app.models.statuses import DownloadStatus
from app.playground import router as playground_router


def _seed_deployment(app, *, status=DeploymentStatus.RUNNING, container_id="cid-1") -> str:
    dep_id = uuid.uuid4().hex
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Deployment(
            id=dep_id, recipe_id="qwen/qwen3.5-4b", variant_name="default",
            model_path="/models/x", port=8100, served_model_name="qwen3.5-4b",
            engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted=crypto.encrypt_token(db, "sk-test-key"),
            container_id=container_id, container_name="c1", image_tag="img",
            status=status, error_key=None, error_params=None,
            created_at=now, updated_at=now,
        ))
        db.commit()
    return dep_id


def _chat_body(dep_id: str) -> dict:
    return {
        "deployment_id": dep_id,
        "messages": [{"role": "user", "content": "hi"}],
        "temperature": 0.7,
        "max_tokens": 128,
    }


def _mock_upstream(monkeypatch, handler):
    def factory():
        return httpx.AsyncClient(transport=httpx.MockTransport(handler))

    async def fake_ip(container_id):
        return "10.0.0.9"

    monkeypatch.setattr(playground_router, "_upstream_client", factory)
    monkeypatch.setattr(playground_router, "_container_ip", fake_ip)


SSE_BODY = (
    b'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'
    b'data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n'
    b"data: [DONE]\n\n"
)


def _sse_response(body: bytes) -> httpx.Response:
    async def stream():
        yield body

    return httpx.Response(
        200, content=stream(), headers={"content-type": "text/event-stream"}
    )


def test_chat_unknown_deployment_returns_404(make_app):
    with TestClient(make_app()) as client:
        login(client)
        resp = client.post("/api/playground/chat", json=_chat_body("missing"))
    assert resp.status_code == 404
    assert resp.json()["detail"] == "deployments.not_found"


def test_chat_not_running_returns_409(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app, status=DeploymentStatus.STOPPED)
        resp = client.post("/api/playground/chat", json=_chat_body(dep_id))
    assert resp.status_code == 409
    assert resp.json()["detail"] == "playground.deployment_not_running"


def test_chat_rejects_out_of_range_params(make_app):
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        assert client.post(
            "/api/playground/chat", json=_chat_body(dep_id) | {"temperature": 2.5}
        ).status_code == 400
        assert client.post(
            "/api/playground/chat", json=_chat_body(dep_id) | {"max_tokens": 0}
        ).status_code == 400
        bad_role = _chat_body(dep_id) | {"messages": [{"role": "tool", "content": "x"}]}
        assert client.post("/api/playground/chat", json=bad_role).status_code == 400


def test_chat_container_without_ip_returns_502(make_app, monkeypatch):
    async def no_ip(container_id):
        return ""

    monkeypatch.setattr(playground_router, "_container_ip", no_ip)
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        resp = client.post("/api/playground/chat", json=_chat_body(dep_id))
    assert resp.status_code == 502
    assert resp.json()["detail"] == "playground.upstream_unreachable"


def test_chat_forwards_openai_body_and_bearer(make_app, monkeypatch):
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("authorization")
        captured["body"] = json.loads(request.content)
        return _sse_response(SSE_BODY)

    _mock_upstream(monkeypatch, handler)
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        body = {
            "deployment_id": dep_id,
            "messages": [
                {"role": "system", "content": "Be terse."},
                {"role": "user", "content": "hi"},
                {"role": "assistant", "content": "hey"},
                {"role": "user", "content": "again"},
            ],
            "temperature": 1.2,
            "max_tokens": 64,
        }
        resp = client.post("/api/playground/chat", json=body)
    assert resp.status_code == 200
    assert captured["url"] == "http://10.0.0.9:8000/v1/chat/completions"
    assert captured["auth"] == "Bearer sk-test-key"
    assert captured["body"]["model"] == "qwen3.5-4b"
    assert captured["body"]["stream"] is True
    assert captured["body"]["stream_options"] == {"include_usage": True}
    assert captured["body"]["temperature"] == 1.2
    assert captured["body"]["max_tokens"] == 64
    assert [m["role"] for m in captured["body"]["messages"]] == [
        "system", "user", "assistant", "user",
    ]


def test_chat_forwards_sse_bytes_verbatim(make_app, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return _sse_response(SSE_BODY)

    _mock_upstream(monkeypatch, handler)
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        with client.stream(
            "POST", "/api/playground/chat", json=_chat_body(dep_id)
        ) as resp:
            assert resp.status_code == 200
            assert resp.headers["content-type"].startswith("text/event-stream")
            assert b"".join(resp.iter_bytes()) == SSE_BODY


def test_chat_upstream_connect_error_returns_502(make_app, monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    _mock_upstream(monkeypatch, handler)
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        resp = client.post("/api/playground/chat", json=_chat_body(dep_id))
    assert resp.status_code == 502
    assert resp.json()["detail"] == "playground.upstream_unreachable"


def test_chat_midstream_error_injects_interrupt_event(make_app, monkeypatch):
    async def broken():
        yield b'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'
        raise httpx.ReadError("upstream died")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, content=broken(), headers={"content-type": "text/event-stream"}
        )

    _mock_upstream(monkeypatch, handler)
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        with client.stream(
            "POST", "/api/playground/chat", json=_chat_body(dep_id)
        ) as resp:
            assert resp.status_code == 200
            body = b"".join(resp.iter_bytes())
    assert body.startswith(b'data: {"choices":[{"delta":{"content":"Hi"}}]}')
    assert body.endswith(
        b'data: {"error": {"key": "playground.stream_interrupted"}}\n\n'
    )


def _get_recipe(app, recipe_id: str):
    return next(r for r in app.state.recipe_snapshot.recipes if r.id == recipe_id)


def _seed_completed_download(app, settings, recipe_id: str, variant_name: str):
    dest = settings.models_dir / recipe_id / variant_name
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "config.json").write_text("{}")
    (dest / "model.safetensors").write_bytes(b"x")
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Download(
            id=uuid.uuid4().hex, recipe_id=recipe_id, variant_name=variant_name,
            source="hf", repo_id="seed", dest_path=str(dest),
            status=DownloadStatus.COMPLETED,
            fail_reason=None, retry_count=0, bytes_done=1, bytes_total=1,
            hf_token_encrypted=None, created_at=now, updated_at=now,
        ))
        db.commit()
    return dest


async def _wait_terminal(app, deployment_id: str, timeout: float = 45.0) -> str:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.2)
        with app.state.session_factory() as db:
            status = db.get(Deployment, deployment_id).status
        if status in service.SETTLED_STATUSES | {DeploymentStatus.RUNNING}:
            return status
    return status


def test_chat_against_stub_end_to_end(
    make_app, docker_client, stub_image, clean_containers, tmp_path
):
    app = make_app(
        VLLM_IMAGE_OVERRIDE=stub_image,
        DEPLOY_HEALTH_POLL_SECONDS="0.2",
        MODELS_DIR=str(tmp_path / "models"),
    )
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def deploy():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        return dep_id, await _wait_terminal(app, dep_id)

    dep_id, status = asyncio.run(deploy())
    assert status == DeploymentStatus.RUNNING

    with TestClient(app) as client:
        login(client)
        with client.stream(
            "POST", "/api/playground/chat", json=_chat_body(dep_id)
        ) as resp:
            assert resp.status_code == 200
            text = "".join(resp.iter_text())

    events = [line for line in text.split("\n\n") if line.startswith("data: ")]
    assert events[-1] == "data: [DONE]"
    payloads = [json.loads(e.removeprefix("data: ")) for e in events[:-1]]
    content = "".join(
        p["choices"][0]["delta"].get("content", "")
        for p in payloads
        if p.get("choices")
    )
    assert content == "Hello from the stub model."
    usage = next(p["usage"] for p in payloads if p.get("usage"))
    assert usage["total_tokens"] > 0


def _post_chats(make_app, monkeypatch, *bodies):
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.content)
        return _sse_response(SSE_BODY)

    _mock_upstream(monkeypatch, handler)
    app = make_app()
    results = []
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        for body in bodies:
            captured.clear()
            resp = client.post(
                "/api/playground/chat", json={"deployment_id": dep_id, **body}
            )
            results.append((resp.status_code, captured.get("body")))
    return results


def _user(content) -> dict:
    return {"messages": [{"role": "user", "content": content}]}


def test_omitted_sampling_fields_are_not_forwarded(make_app, monkeypatch):
    [(status, upstream)] = _post_chats(make_app, monkeypatch, _user("hi"))
    assert status == 200
    for key in ("temperature", "top_p", "max_tokens"):
        assert key not in upstream


def test_top_p_forwarded_and_validated(make_app, monkeypatch):
    ok, zero, too_big = _post_chats(
        make_app, monkeypatch,
        {**_user("hi"), "top_p": 0.9},
        {**_user("hi"), "top_p": 0},
        {**_user("hi"), "top_p": 1.5},
    )
    assert ok[0] == 200
    assert ok[1]["top_p"] == 0.9
    assert zero[0] == 400
    assert too_big[0] == 400


def test_image_content_parts_forwarded_verbatim(make_app, monkeypatch):
    content = [
        {"type": "text", "text": "what?"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
    ]
    [(status, upstream)] = _post_chats(make_app, monkeypatch, _user(content))
    assert status == 200
    assert upstream["messages"][0]["content"] == content


def test_non_data_image_url_rejected(make_app, monkeypatch):
    def image(url):
        return _user([{"type": "image_url", "image_url": {"url": url}}])

    results = _post_chats(
        make_app, monkeypatch,
        image("https://example.com/a.png"),
        image("data:image/svg+xml;base64,AAAA"),
    )
    assert [status for status, _ in results] == [400, 400]


def _post_with_upstream(make_app, monkeypatch, response: httpx.Response, **extra):
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.content)
        return response

    _mock_upstream(monkeypatch, handler)
    app = make_app()
    with TestClient(app) as client:
        login(client)
        dep_id = _seed_deployment(app)
        resp = client.post(
            "/api/playground/chat", json={"deployment_id": dep_id, **_user("hi"), **extra}
        )
    return resp, captured.get("body")


def test_non_stream_returns_upstream_json(make_app, monkeypatch):
    payload = {
        "choices": [{"message": {"content": "hi", "reasoning": "r"}}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }
    resp, upstream = _post_with_upstream(
        make_app, monkeypatch, httpx.Response(200, json=payload), stream=False
    )
    assert resp.status_code == 200
    assert resp.json() == payload
    assert upstream["stream"] is False
    assert "stream_options" not in upstream


_IMAGE_LIMIT = {"error": {"message": "At most 1 image(s) may be provided in one prompt."}}


def test_upstream_400_stream_returns_reason(make_app, monkeypatch):
    resp, _ = _post_with_upstream(
        make_app, monkeypatch, httpx.Response(400, json=_IMAGE_LIMIT), stream=True
    )
    assert resp.status_code == 400
    assert resp.json() == {
        "detail": "playground.upstream_rejected",
        "upstream_message": "At most 1 image(s) may be provided in one prompt.",
    }


def test_upstream_400_non_stream_returns_reason(make_app, monkeypatch):
    resp, _ = _post_with_upstream(
        make_app, monkeypatch, httpx.Response(400, json=_IMAGE_LIMIT), stream=False
    )
    assert resp.status_code == 400
    assert resp.json() == {
        "detail": "playground.upstream_rejected",
        "upstream_message": "At most 1 image(s) may be provided in one prompt.",
    }


def test_upstream_top_level_message_used(make_app, monkeypatch):
    resp, _ = _post_with_upstream(
        make_app, monkeypatch,
        httpx.Response(400, json={"message": "too long", "object": "error"}),
    )
    assert resp.status_code == 400
    assert resp.json()["upstream_message"] == "too long"


def test_upstream_error_non_json_body(make_app, monkeypatch):
    resp, _ = _post_with_upstream(
        make_app, monkeypatch, httpx.Response(502, text="<html>bad gateway</html>")
    )
    assert resp.status_code == 502
    assert resp.json() == {"detail": "playground.upstream_rejected", "upstream_message": None}


def test_upstream_message_truncated(make_app, monkeypatch):
    resp, _ = _post_with_upstream(
        make_app, monkeypatch,
        httpx.Response(400, json={"error": {"message": "x" * 800}}),
    )
    assert len(resp.json()["upstream_message"]) == 500
