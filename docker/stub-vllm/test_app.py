import json

from fastapi.testclient import TestClient

from app import app

client = TestClient(app)


def test_health_returns_200():
    assert client.get("/health").status_code == 200


def test_models_lists_stub_model():
    resp = client.get("/v1/models")
    assert resp.status_code == 200
    body = resp.json()
    assert body["object"] == "list"
    assert body["data"][0]["id"] == "stub-model"


def test_chat_completions_non_stream():
    resp = client.post(
        "/v1/chat/completions",
        json={"model": "stub-model", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["object"] == "chat.completion"
    assert body["choices"][0]["message"]["content"]
    assert body["choices"][0]["finish_reason"] == "stop"
    assert body["usage"]["total_tokens"] > 0


def test_chat_completions_stream_emits_sse_and_done():
    with client.stream(
        "POST",
        "/v1/chat/completions",
        json={
            "model": "stub-model",
            "stream": True,
            "messages": [{"role": "user", "content": "hi"}],
        },
    ) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        body = "".join(resp.iter_text())

    events = [line for line in body.split("\n\n") if line.startswith("data: ")]
    assert events[-1] == "data: [DONE]"
    first_chunk = json.loads(events[0].removeprefix("data: "))
    assert first_chunk["object"] == "chat.completion.chunk"
    assert first_chunk["choices"][0]["delta"]["content"]


def test_health_delayed_returns_503(monkeypatch):
    import importlib

    from fastapi.testclient import TestClient

    monkeypatch.setenv("STUB_STARTUP_DELAY", "9999")
    import app as app_module
    importlib.reload(app_module)
    client = TestClient(app_module.app)
    assert client.get("/health").status_code == 503

    monkeypatch.setenv("STUB_STARTUP_DELAY", "0")
    importlib.reload(app_module)
    client = TestClient(app_module.app)
    assert client.get("/health").status_code == 200


def test_stream_include_usage_emits_usage_chunk_before_done():
    with client.stream(
        "POST",
        "/v1/chat/completions",
        json={
            "model": "stub-model",
            "stream": True,
            "stream_options": {"include_usage": True},
            "messages": [{"role": "user", "content": "hi"}],
        },
    ) as resp:
        body = "".join(resp.iter_text())

    events = [line for line in body.split("\n\n") if line.startswith("data: ")]
    assert events[-1] == "data: [DONE]"
    usage_chunk = json.loads(events[-2].removeprefix("data: "))
    assert usage_chunk["choices"] == []
    assert usage_chunk["usage"]["completion_tokens"] > 0
    assert usage_chunk["usage"]["total_tokens"] > 0


def test_stream_without_include_usage_has_no_usage_chunk():
    with client.stream(
        "POST",
        "/v1/chat/completions",
        json={
            "model": "stub-model",
            "stream": True,
            "messages": [{"role": "user", "content": "hi"}],
        },
    ) as resp:
        body = "".join(resp.iter_text())

    payloads = [
        json.loads(line.removeprefix("data: "))
        for line in body.split("\n\n")
        if line.startswith("data: ") and line != "data: [DONE]"
    ]
    assert all("usage" not in p for p in payloads)
