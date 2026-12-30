import json
import time
from datetime import UTC, datetime

from conftest import TEST_MANAGED_LABEL, login
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.models import Deployment, Download
from app.deployments import router, service
from app.deployments.router import DeploymentOut
from app.deployments.statuses import DeploymentStatus
from app.models.statuses import DownloadStatus


def _seed_model(app, recipe_id: str, variant_name: str) -> None:
    settings = Settings()
    dest = settings.models_dir / recipe_id / variant_name
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "config.json").write_text("{}")
    (dest / "model.safetensors").write_bytes(b"x")
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Download(
            id="seed-dl", recipe_id=recipe_id, variant_name=variant_name, source="hf",
            repo_id="seed", dest_path=str(dest), status=DownloadStatus.COMPLETED, fail_reason=None,
            retry_count=0, bytes_done=1, bytes_total=1, hf_token_encrypted=None,
            created_at=now, updated_at=now,
        ))
        db.commit()


def test_precheck_endpoint(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        resp = client.post("/api/deployments/precheck", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        assert resp.status_code == 200
        data = resp.json()
        assert data["ok"] is True
        assert data["model_ready"] is False
        assert data["gpu_indices"] == [0]
        assert data["port"] == 8100
        assert data["image_tag"].startswith("vllm/vllm-openai:v")


def test_precheck_unknown_recipe_404(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        resp = client.post("/api/deployments/precheck", json={
            "recipe_id": "nope/nope", "variant_name": "default",
        })
        assert resp.status_code == 404
        assert resp.json()["detail"] == "recipes.not_found"


def test_create_rejects_control_flag_in_extra_args(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "extra_args": "--model /evil",
        })
        assert resp.status_code == 400
        assert resp.json()["detail"] == "deployments.override_invalid"


def test_create_rejects_unknown_param(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"nope": 1},
        })
        assert resp.status_code == 400
        assert resp.json()["detail"] == "deployments.override_invalid"


def test_tests_use_container_names_other_instances_cannot_take():
    assert service.container_name_for("qwen/qwen3.5-4b") == (
        f"{TEST_MANAGED_LABEL}-qwen-qwen3-5-4b"
    )


def test_create_list_get_flow(make_app, tmp_path, docker_client, stub_image, clean_containers):
    app = make_app(
        MODELS_DIR=str(tmp_path / "models"),
        VLLM_IMAGE_OVERRIDE=stub_image,
        DEPLOY_HEALTH_POLL_SECONDS="0.2",
    )
    with TestClient(app) as client:
        login(client)
        _seed_model(app, "qwen/qwen3.5-4b", "default")
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        assert resp.status_code == 200
        created = resp.json()
        assert created["status"] == DeploymentStatus.PENDING
        assert "api_key" not in created
        dep_id = created["id"]

        listed = client.get(
            "/api/deployments",
            params={"recipe_id": "qwen/qwen3.5-4b", "variant_name": "default"},
        ).json()
        assert [d["id"] for d in listed] == [dep_id]

        deadline = time.time() + 45
        status = created["status"]
        while time.time() < deadline:
            status = client.get(f"/api/deployments/{dep_id}").json()["status"]
            if status in {
                DeploymentStatus.RUNNING, DeploymentStatus.FAILED, DeploymentStatus.STOPPED,
            }:
                break
            time.sleep(0.3)
        assert status == DeploymentStatus.RUNNING

        assert client.delete(f"/api/deployments/{dep_id}").status_code == 204
        assert client.get(f"/api/deployments/{dep_id}").status_code == 404


def test_retry_and_delete_flow(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        created = resp.json()
        assert created["status"] == DeploymentStatus.FAILED
        assert created["error_key"] == "deployments.error.model_files_missing"
        dep_id = created["id"]

        retried = client.post(f"/api/deployments/{dep_id}/retry", json={})
        assert retried.status_code == 200
        assert retried.json()["status"] == DeploymentStatus.FAILED

        assert client.post(f"/api/deployments/{dep_id}/cancel").status_code == 409

        assert client.delete(f"/api/deployments/{dep_id}").status_code == 204
        assert client.get(f"/api/deployments/{dep_id}").status_code == 404


def test_logs_stream_terminal_snapshot(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        dep_id = resp.json()["id"]
        with client.stream("GET", f"/api/deployments/{dep_id}/logs") as stream:
            first = next(stream.iter_lines())
            assert first.startswith("data: ")
            assert '"failed"' in first


def test_events_stream_snapshot_tagged_with_deployment_id(make_app, tmp_path):
    from test_hardware_api import _live_server

    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with _live_server(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        dep_id = resp.json()["id"]
        with client.stream("GET", "/api/deployments/events") as stream:
            first = next(line for line in stream.iter_lines() if line.startswith("data: "))
            payload = json.loads(first[len("data: "):])
            assert payload["deployment_id"] == dep_id
            assert payload["status"] == DeploymentStatus.FAILED


def test_logs_stream_unregisters_queue_on_snapshot_read_exception(make_app, tmp_path, monkeypatch):
    from app.deployments import streams
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
        })
        dep_id = resp.json()["id"]

        def broken_factory():
            class BrokenDB:
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    pass

                def get(self, *args, **kwargs):
                    raise RuntimeError("Simulated DB connection error")

            return BrokenDB()

        monkeypatch.setattr(app.state, "session_factory", broken_factory)

        assert len(streams._subscribers.get(dep_id, [])) == 0

        try:
            with client.stream("GET", f"/api/deployments/{dep_id}/logs") as stream:
                next(stream.iter_lines())
        except Exception:
            pass

        assert len(streams._subscribers.get(dep_id, [])) == 0


def test_retry_without_overrides_preserves_engine_overrides(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"max_model_len": 8192},
        })
        created = resp.json()
        assert created["status"] == DeploymentStatus.FAILED
        assert created["engine_overrides"] == {"params": {"max_model_len": 8192}, "extra_args": []}
        dep_id = created["id"]

        retried = client.post(f"/api/deployments/{dep_id}/retry", json={"port": 8101})
        assert retried.status_code == 200
        assert retried.json()["engine_overrides"] == {
            "params": {"max_model_len": 8192}, "extra_args": []
        }

        fetched = client.get(f"/api/deployments/{dep_id}").json()
        assert fetched["engine_overrides"] == {"params": {"max_model_len": 8192}, "extra_args": []}


def test_retry_with_explicit_params_replaces_engine_overrides(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"max_model_len": 8192},
        })
        created = resp.json()
        dep_id = created["id"]

        retried = client.post(f"/api/deployments/{dep_id}/retry", json={
            "params": {"max_model_len": 4096},
        })
        assert retried.status_code == 200
        assert retried.json()["engine_overrides"] == {
            "params": {"max_model_len": 4096}, "extra_args": []
        }


def test_retry_with_explicit_empty_params_clears_engine_overrides(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"max_model_len": 8192},
        })
        created = resp.json()
        assert created["engine_overrides"] == {"params": {"max_model_len": 8192}, "extra_args": []}
        dep_id = created["id"]

        retried = client.post(f"/api/deployments/{dep_id}/retry", json={"params": {}})
        assert retried.status_code == 200
        assert retried.json()["engine_overrides"] is None

        fetched = client.get(f"/api/deployments/{dep_id}").json()
        assert fetched["engine_overrides"] is None


def test_retry_rejects_control_flag_in_extra_args(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"max_model_len": 8192},
        })
        created = resp.json()
        dep_id = created["id"]

        retried = client.post(f"/api/deployments/{dep_id}/retry", json={
            "extra_args": "--model /evil",
        })
        assert retried.status_code == 400
        assert retried.json()["detail"] == "deployments.override_invalid"


def _row_fields(**overrides) -> Deployment:
    fields = dict(
        id="dep1", recipe_id="r", variant_name="v", model_path="/m", port=8100,
        served_model_name="m", engine_overrides=None, gpu_indices="[0]",
        api_key_encrypted="enc", container_id=None, container_name=None,
        image_tag="t", status=DeploymentStatus.RUNNING, error_key=None, error_params=None,
        started_at=None, created_at=1, updated_at=1,
    )
    fields.update(overrides)
    return Deployment(**fields)


def test_deployment_out_serializes_started_at_iso():
    epoch = int(datetime(2026, 7, 13, 2, 30, tzinfo=UTC).timestamp())
    out = DeploymentOut.from_row(_row_fields(started_at=epoch))
    assert out.started_at == "2026-07-13T02:30:00+00:00"
    assert DeploymentOut.from_row(_row_fields(started_at=None)).started_at is None


def _seed_vanished_variant(app) -> str:
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Deployment(
            id="gone-dep", recipe_id="qwen/qwen3.5-4b", variant_name="gone",
            model_path="/m", port=8100, served_model_name="x", engine_overrides=None,
            gpu_indices="[0]", api_key_encrypted="enc", container_id=None,
            container_name=None, image_tag="t", status=DeploymentStatus.STOPPED,
            error_key=None, error_params=None, started_at=None, created_at=now, updated_at=now,
        ))
        db.commit()
    return "gone-dep"


def test_start_with_vanished_variant_404(make_app):
    app = make_app()
    dep_id = _seed_vanished_variant(app)
    with TestClient(app) as client:
        login(client)
        resp = client.post(f"/api/deployments/{dep_id}/start")
        assert resp.status_code == 404
        assert resp.json()["detail"] == "deployments.variant_not_found"


def test_retry_with_vanished_variant_404(make_app):
    app = make_app()
    dep_id = _seed_vanished_variant(app)
    with TestClient(app) as client:
        login(client)
        resp = client.post(f"/api/deployments/{dep_id}/retry", json={})
        assert resp.status_code == 404
        assert resp.json()["detail"] == "deployments.variant_not_found"


def test_regenerate_key_with_vanished_variant_404(make_app):
    app = make_app()
    dep_id = _seed_vanished_variant(app)
    with TestClient(app) as client:
        login(client)
        resp = client.post(f"/api/deployments/{dep_id}/regenerate-key")
        assert resp.status_code == 404
        assert resp.json()["detail"] == "deployments.variant_not_found"


def test_deployment_out_exposes_failure_log_and_smoke_result():
    epoch = int(datetime(2026, 7, 13, 2, 30, tzinfo=UTC).timestamp())
    out = DeploymentOut.from_row(_row_fields(
        failure_log="boom", failed_at=epoch,
        smoke_result=json.dumps({"ok": True, "latency_ms": 12, "ran_at": epoch}),
    ))
    assert out.failure_log == "boom"
    assert out.failed_at == "2026-07-13T02:30:00+00:00"
    assert out.smoke_result == {"ok": True, "latency_ms": 12, "ran_at": epoch}
    empty = DeploymentOut.from_row(_row_fields())
    assert (empty.failure_log, empty.failed_at, empty.smoke_result) == (None, None, None)


def _create_failed(client, **body) -> dict:
    resp = client.post("/api/deployments", json={
        "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default", **body,
    })
    assert resp.status_code == 200
    return resp.json()


def test_create_stores_startup_timeout_in_overrides(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        created = _create_failed(client, startup_timeout_minutes=90)
        assert created["engine_overrides"] == {
            "params": {}, "extra_args": [], "startup_timeout_minutes": 90,
        }
        assert created["failed_at"] is not None


def test_create_rejects_out_of_range_startup_timeout(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "startup_timeout_minutes": 1441,
        })
        assert resp.status_code == 400
        assert resp.json()["detail"] == "deployments.override_invalid"


def test_retry_with_startup_timeout_only_sets_it(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(client)["id"]
        retried = client.post(
            f"/api/deployments/{dep_id}/retry", json={"startup_timeout_minutes": 60}
        )
        assert retried.status_code == 200
        assert retried.json()["engine_overrides"]["startup_timeout_minutes"] == 60


def test_retry_precheck_failure_clears_stale_failure_log(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        dep_id = _create_failed(client)["id"]
        with app.state.session_factory() as db:
            db.get(Deployment, dep_id).failure_log = "old run"
            db.commit()
        retried = client.post(f"/api/deployments/{dep_id}/retry", json={}).json()
        assert retried["status"] == DeploymentStatus.FAILED
        assert retried["failure_log"] is None


def test_update_config_on_failed_replaces_overrides(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(client, params={"max_model_len": 8192})["id"]
        resp = client.put(f"/api/deployments/{dep_id}/config", json={
            "served_model_name": "renamed", "params": {"max_model_len": 4096},
            "extra_args": "--dtype half", "startup_timeout_minutes": 45,
        })
        assert resp.status_code == 200
        data = resp.json()
        assert data["served_model_name"] == "renamed"
        assert data["engine_overrides"] == {
            "params": {"max_model_len": 4096}, "extra_args": ["--dtype", "half"],
            "startup_timeout_minutes": 45,
        }


def test_update_config_rejects_invalid_before_touching_deployment(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(client)["id"]
        resp = client.put(f"/api/deployments/{dep_id}/config", json={"extra_args": "--model /x"})
        assert resp.status_code == 400
        assert resp.json()["detail"] == "deployments.override_invalid"


def test_update_config_rejects_transitional_state(make_app):
    app = make_app()
    with app.state.session_factory() as db:
        db.add(_row_fields(
            id="busy", recipe_id="qwen/qwen3.5-4b", variant_name="default",
            status=DeploymentStatus.CHECKING_HEALTH,
        ))
        db.commit()
    with TestClient(app) as client:
        login(client)
        resp = client.put("/api/deployments/busy/config", json={})
        assert resp.status_code == 409
        assert resp.json()["detail"] == "deployments.invalid_state"


def test_update_config_not_found(make_app):
    with TestClient(make_app()) as client:
        login(client)
        assert client.put("/api/deployments/nope/config", json={}).status_code == 404


def test_engine_images_endpoint(make_app, monkeypatch):
    from app.deployments import service

    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.25.0")
    monkeypatch.setattr(service, "_docker_local_image_tags", lambda repo: {"v0.26.0"})
    with TestClient(make_app()) as client:
        login(client)
        resp = client.get("/api/engine-images", params={"min_version": "0.20.0"})
        assert resp.status_code == 200
        assert resp.json() == {
            "repo": "vllm/vllm-openai",
            "default_tag": "v0.25.0",
            "images": [
                {"tag": "v0.26.0", "default": False, "present": True},
                {"tag": "v0.25.0", "default": True, "present": False},
            ],
        }


def test_precheck_endpoint_accepts_params_and_image_tag(make_app, tmp_path, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "12")
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        resp = client.post("/api/deployments/precheck", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"gpu_memory_utilization": 0.9}, "image_tag": "v0.27.0",
        })
        assert resp.status_code == 200
        data = resp.json()
        assert data["image_tag"] == "vllm/vllm-openai:v0.27.0"
        assert "deploy.warnings.vram_over_free" in [w["key"] for w in data["warnings"]]


def test_precheck_endpoint_rejects_invalid_params(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        resp = client.post("/api/deployments/precheck", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "params": {"gpu_memory_utilization": 2},
        })
        assert resp.status_code == 400
        assert resp.json()["detail"] == "deployments.override_invalid"


def test_create_stores_image_tag_and_env_in_overrides(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        created = _create_failed(client, image_tag="v0.27.0", env={"HF_HUB_OFFLINE": "1"})
        assert created["engine_overrides"] == {
            "params": {}, "extra_args": [], "image_tag": "v0.27.0",
            "env": {"HF_HUB_OFFLINE": "1"},
        }
        assert created["image_tag"] == "vllm/vllm-openai:v0.27.0"


def test_create_rejects_reserved_env_key(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        resp = client.post("/api/deployments", json={
            "recipe_id": "qwen/qwen3.5-4b", "variant_name": "default",
            "env": {"CUDA_VISIBLE_DEVICES": "1"},
        })
        assert resp.status_code == 400
        assert resp.json()["detail"] == "deployments.override_invalid"


def test_retry_with_image_tag_only_sets_it(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(client)["id"]
        retried = client.post(f"/api/deployments/{dep_id}/retry", json={"image_tag": "v0.27.0"})
        assert retried.status_code == 200
        assert retried.json()["engine_overrides"]["image_tag"] == "v0.27.0"


def test_update_config_replaces_env(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(client, env={"A": "1"})["id"]
        resp = client.put(f"/api/deployments/{dep_id}/config", json={"env": {"B": "2"}})
        assert resp.status_code == 200
        assert resp.json()["engine_overrides"]["env"] == {"B": "2"}


def test_detail_includes_masked_startup_command(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(
            client, params={"max_model_len": 4096}, extra_args="--dtype half",
        )["id"]
        detail = client.get(f"/api/deployments/{dep_id}").json()
        command = detail["command"]
        assert command[command.index("--max-model-len") + 1] == "4096"
        assert command[-2:] == ["--dtype", "half"]
        assert not any("api-key" in tok for tok in command)
        assert not any(detail["api_key"] in tok for tok in command)
        assert detail["model_path"] == ""
        assert "command" not in client.get("/api/deployments").json()[0]


def test_detail_command_shows_fitted_utilization_only_while_container_exists(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        dep_id = _create_failed(client)["id"]
        before = client.get(f"/api/deployments/{dep_id}").json()["command"]
        assert "--gpu-memory-utilization" not in before
        with app.state.session_factory() as db:
            row = db.get(Deployment, dep_id)
            row.fitted_gpu_memory_utilization = 0.62
            row.container_id = "cid"
            db.commit()
        command = client.get(f"/api/deployments/{dep_id}").json()["command"]
        assert command[command.index("--gpu-memory-utilization") + 1] == "0.62"
        with app.state.session_factory() as db:
            db.get(Deployment, dep_id).container_id = None
            db.commit()
        after = client.get(f"/api/deployments/{dep_id}").json()["command"]
        assert "--gpu-memory-utilization" not in after


def test_detail_includes_startup_command_for_custom_recipe(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        recipe_id = client.post(
            "/api/recipes/custom", json={"source": "hf", "repo_id": "acme/Tiny-1B"},
        ).json()["id"]
        dep_id = _create_failed(
            client, recipe_id=recipe_id, params={"max_model_len": 4096},
        )["id"]
        command = client.get(f"/api/deployments/{dep_id}").json()["command"]
        assert command[command.index("--max-model-len") + 1] == "4096"


def test_detail_command_empty_when_variant_vanished(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_vanished_variant(app)
    monkeypatch.setattr(router.crypto, "decrypt_token", lambda db, enc: "sk-test")
    with TestClient(app) as client:
        login(client)
        resp = client.get(f"/api/deployments/{dep_id}")
        assert resp.status_code == 200
        assert resp.json()["command"] == []


def test_deployment_out_exposes_last_good_overrides():
    good = '{"params": {"max_model_len": 4096}, "extra_args": []}'
    out = DeploymentOut.from_row(_row_fields(last_good_overrides=good))
    assert out.last_good_overrides == {"params": {"max_model_len": 4096}, "extra_args": []}
    assert DeploymentOut.from_row(_row_fields()).last_good_overrides is None


def test_retry_restore_last_good_replaces_overrides(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    with TestClient(app) as client:
        login(client)
        dep_id = _create_failed(client, params={"max_model_len": 99999})["id"]
        with app.state.session_factory() as db:
            db.get(Deployment, dep_id).last_good_overrides = json.dumps(
                {"params": {"max_model_len": 4096}, "extra_args": ["--dtype", "half"]}
            )
            db.commit()
        resp = client.post(f"/api/deployments/{dep_id}/retry", json={"restore_last_good": True})
        assert resp.status_code == 200
        assert resp.json()["engine_overrides"] == {
            "params": {"max_model_len": 4096}, "extra_args": ["--dtype", "half"],
        }


def test_retry_restore_last_good_without_record_409(make_app, tmp_path):
    with TestClient(make_app(MODELS_DIR=str(tmp_path / "models"))) as client:
        login(client)
        dep_id = _create_failed(client, params={"max_model_len": 99999})["id"]
        resp = client.post(f"/api/deployments/{dep_id}/retry", json={"restore_last_good": True})
        assert resp.status_code == 409
        assert resp.json()["detail"] == "deployments.invalid_state"
