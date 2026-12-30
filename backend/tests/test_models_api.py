import json

import httpx
import pytest
from conftest import login
from fastapi.testclient import TestClient
from huggingface_hub.errors import OfflineModeIsEnabled

from app.models.statuses import DownloadStatus


def test_precheck_requires_auth(client):
    resp = client.post(
        "/api/models/precheck", json={"recipe_id": "x", "variant_name": "y", "source": "hf"}
    )
    assert resp.status_code == 401


def test_precheck_fits(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        resp = client.post(
            "/api/models/precheck",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["repo_id"] == "Qwen/Qwen3.5-4B"
    assert data["fits"] is True


def test_precheck_recipe_not_found(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        resp = client.post(
            "/api/models/precheck",
            json={"recipe_id": "nope/nothing", "variant_name": "default", "source": "hf"},
        )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "recipes.not_found"}


def test_precheck_modelscope_unavailable_for_quantized_variant(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        resp = client.post(
            "/api/models/precheck",
            json={
                "recipe_id": "qwen/qwen3.5-27b",
                "variant_name": "fp8",
                "source": "modelscope",
            },
        )
    assert resp.status_code == 400
    assert resp.json() == {"detail": "models.source_unavailable"}


def test_precheck_unknown_variant_returns_404(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        resp = client.post(
            "/api/models/precheck",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "does-not-exist", "source": "hf"},
        )
    assert resp.status_code == 404
    assert resp.json() == {"detail": "models.variant_not_found"}


def _read_sse_events(
    client, download_id,
    stop_statuses=(
        DownloadStatus.COMPLETED, DownloadStatus.FAILED,
        DownloadStatus.CANCELED, DownloadStatus.AWAITING_TOKEN,
    ),
):
    events = []
    with client.stream("GET", f"/api/models/downloads/{download_id}/stream") as resp:
        for line in resp.iter_lines():
            if not line.startswith("data: "):
                continue
            payload = json.loads(line.removeprefix("data: "))
            events.append(payload)
            if payload["status"] in stop_statuses:
                break
    return events


def test_start_download_and_stream_to_completion(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        start = client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
        assert start.status_code == 200
        download_id = start.json()["id"]

        events = _read_sse_events(client, download_id)
        assert events[-1]["status"] == DownloadStatus.COMPLETED

        final = client.get(f"/api/models/downloads/{download_id}")
        assert final.json()["status"] == DownloadStatus.COMPLETED


def test_find_download_returns_latest_or_null(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        none_resp = client.get(
            "/api/models/downloads",
            params={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default"},
        )
        assert none_resp.json() is None

        client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
        found = client.get(
            "/api/models/downloads",
            params={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default"},
        )
        assert found.json()["recipe_id"] == "qwen/qwen3.5-4b"


def test_cancel_and_retry_flow(make_app, monkeypatch):
    from app.models.backends import mock
    from app.models.backends.base import DownloadAbortedError

    def hold_until_canceled(repo_id, file, dest_dir, token, on_progress, abort, revision=None):
        abort.wait(timeout=10)
        raise DownloadAbortedError(file.name)

    monkeypatch.setattr(mock, "download_file", hold_until_canceled)
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        start = client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
        download_id = start.json()["id"]
        cancel = client.post(f"/api/models/downloads/{download_id}/cancel")
        assert cancel.status_code == 200
        assert cancel.json()["status"] == DownloadStatus.CANCELED

        retry = client.post(f"/api/models/downloads/{download_id}/retry")
        assert retry.status_code == 200
        assert retry.json()["status"] == DownloadStatus.PENDING


def test_retry_invalid_state_returns_409(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        start = client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
        download_id = start.json()["id"]
        _read_sse_events(client, download_id)

        resp = client.post(f"/api/models/downloads/{download_id}/retry")
    assert resp.status_code == 409
    assert resp.json() == {"detail": "models.invalid_state"}


def test_gated_download_awaits_token_then_submitting_resumes(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        start = client.post(
            "/api/models/downloads",
            json={
                "recipe_id": "meta-llama/llama-3.1-8b-instruct",
                "variant_name": "default",
                "source": "hf",
            },
        )
        download_id = start.json()["id"]
        events = _read_sse_events(client, download_id)
        assert events[-1]["status"] == DownloadStatus.AWAITING_TOKEN

        submit = client.patch(
            f"/api/models/downloads/{download_id}/token", json={"hf_token": "hf_valid"}
        )
        assert submit.status_code == 200
        assert submit.json()["status"] == DownloadStatus.PENDING

        resumed_events = _read_sse_events(
            client, download_id, stop_statuses=(DownloadStatus.COMPLETED, DownloadStatus.FAILED)
        )
    assert resumed_events[-1]["status"] == DownloadStatus.COMPLETED


def test_register_local_missing_files_returns_400(make_app, tmp_path):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        empty_dir = tmp_path / "empty"
        empty_dir.mkdir()
        resp = client.post(
            "/api/models/local",
            json={
                "recipe_id": "qwen/qwen3.5-4b",
                "variant_name": "default",
                "path": str(empty_dir),
            },
        )
    assert resp.status_code == 400
    assert resp.json() == {"detail": "models.local.missing_files"}


def test_register_local_success_returns_completed(make_app, tmp_path):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        local_dir = tmp_path / "local-model"
        local_dir.mkdir()
        (local_dir / "config.json").write_text("{}")
        (local_dir / "model.safetensors").write_bytes(b"0")
        resp = client.post(
            "/api/models/local",
            json={
                "recipe_id": "qwen/qwen3.5-4b",
                "variant_name": "default",
                "path": str(local_dir),
            },
        )
    assert resp.status_code == 200
    assert resp.json()["status"] == DownloadStatus.COMPLETED
    assert resp.json()["source"] == "local"
    assert resp.json()["disk_state"] == "ok"
    assert resp.json()["fail_detail"] is None


def test_find_download_reports_disk_state_after_files_vanish(make_app, tmp_path):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        local_dir = tmp_path / "local-model"
        local_dir.mkdir()
        (local_dir / "config.json").write_text("{}")
        (local_dir / "model.safetensors").write_bytes(b"0")
        client.post(
            "/api/models/local",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
                  "path": str(local_dir)},
        )
        (local_dir / "model.safetensors").unlink()
        resp = client.get(
            "/api/models/downloads",
            params={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default"},
        )
    assert resp.json()["disk_state"] == "empty"


def test_redownload_after_complete_resets_to_pending(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        start = client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
        download_id = start.json()["id"]
        _read_sse_events(client, download_id)

        resp = client.post(f"/api/models/downloads/{download_id}/redownload")
        assert resp.status_code == 200
        assert resp.json()["status"] == DownloadStatus.PENDING
        _read_sse_events(client, download_id)


def test_redownload_unknown_id_returns_404(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        resp = client.post("/api/models/downloads/nope/redownload")
    assert resp.status_code == 404
    assert resp.json() == {"detail": "models.not_found"}


def test_precheck_reports_access_and_uses_global_token(make_app):
    gated = {"recipe_id": "meta-llama/llama-3.1-8b-instruct", "variant_name": "default",
             "source": "hf"}
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        assert client.post("/api/models/precheck", json=gated).status_code == 401
        client.put("/api/settings/parameters", json={"hf_token": "hf_global_token"})
        resp = client.post("/api/models/precheck", json=gated)
    assert resp.status_code == 200
    assert resp.json()["access"] == "accessible"


def test_download_out_carries_revision_and_queue_position(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        start = client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        )
        assert start.json()["queue_position"] is None
        download_id = start.json()["id"]
        _read_sse_events(client, download_id)
        final = client.get(f"/api/models/downloads/{download_id}").json()
    assert final["revision"] == "0000000000000000000000000000000000000000"


def test_delete_download_flow(make_app, tmp_path):
    from app.db.models import Deployment

    models_dir = tmp_path / "models"
    app = make_app(MOCK_MODEL_DOWNLOADS="1", MODELS_DIR=str(models_dir))
    body = {"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"}
    with TestClient(app) as client:
        login(client)
        assert client.delete("/api/models/downloads/nope").status_code == 404
        download_id = client.post("/api/models/downloads", json=body).json()["id"]
        _read_sse_events(client, download_id)
        dest = models_dir / "qwen/qwen3.5-4b" / "default"
        assert dest.is_dir()

        with app.state.session_factory() as db:
            db.add(Deployment(
                id="dep1", recipe_id="qwen/qwen3.5-4b", variant_name="default",
                model_path=str(dest), port=8100, served_model_name="qwen-4b",
                engine_overrides=None, gpu_indices="[0]", api_key_encrypted="x",
                container_id=None, container_name=None, image_tag="v0.25.0", status="running",
                error_key=None, error_params=None, started_at=None, created_at=1, updated_at=1,
            ))
            db.commit()
        busy = client.delete(f"/api/models/downloads/{download_id}")
        assert busy.status_code == 409
        assert busy.json() == {
            "detail": "models.in_use",
            "deployments": [{"id": "dep1", "served_model_name": "qwen-4b", "status": "running"}],
        }

        with app.state.session_factory() as db:
            db.delete(db.get(Deployment, "dep1"))
            db.commit()
        resp = client.delete(f"/api/models/downloads/{download_id}")
        assert resp.status_code == 204
        assert client.get(f"/api/models/downloads/{download_id}").status_code == 404
    assert not dest.exists()


def test_cancel_after_completion_returns_409_and_stays_completed(make_app):
    with TestClient(make_app(MOCK_MODEL_DOWNLOADS="1")) as client:
        login(client)
        download_id = client.post(
            "/api/models/downloads",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": "hf"},
        ).json()["id"]
        _read_sse_events(client, download_id)
        resp = client.post(f"/api/models/downloads/{download_id}/cancel")
        assert resp.status_code == 409
        assert resp.json() == {"detail": "models.invalid_state"}
        current = client.get(f"/api/models/downloads/{download_id}").json()
    assert current["status"] == DownloadStatus.COMPLETED


def test_redownload_in_use_returns_409_with_deployments(make_app, monkeypatch):
    from app.models import service

    users = [{"id": "dep1", "served_model_name": "qwen-4b", "status": "running"}]

    def in_use(*args):
        raise service.DownloadInUseError(users)

    monkeypatch.setattr(service, "redownload", in_use)
    with TestClient(make_app()) as client:
        login(client)
        resp = client.post("/api/models/downloads/d1/redownload")
    assert resp.status_code == 409
    assert resp.json() == {"detail": "models.in_use", "deployments": users}


@pytest.mark.parametrize(
    "error",
    [
        httpx.ConnectError("offline"),
        httpx.HTTPStatusError("503", request=None, response=None),
        OfflineModeIsEnabled("offline mode"),
    ],
)
@pytest.mark.parametrize("source", ["hf", "modelscope"])
def test_precheck_hub_failure_returns_502(make_app, monkeypatch, error, source):
    from app.models.backends import huggingface, modelscope

    def fail(*args, **kwargs):
        raise error

    monkeypatch.setattr(huggingface, "list_files", fail)
    monkeypatch.setattr(modelscope, "list_files", fail)
    with TestClient(make_app()) as client:
        login(client)
        resp = client.post(
            "/api/models/precheck",
            json={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", "source": source},
        )
    assert resp.status_code == 502
    assert resp.json() == {"detail": "models.hub_unreachable"}
