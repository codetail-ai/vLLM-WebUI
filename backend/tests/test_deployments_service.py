import asyncio
import json
import socket
import time
import uuid
from pathlib import Path

import pytest
from conftest import TEST_MANAGED_LABEL

from app import i18n_keys
from app.config import Settings
from app.db.models import Deployment, Download
from app.deployments import errors, service, streams
from app.deployments import overrides as service_overrides
from app.deployments.statuses import DeploymentStatus
from app.models.statuses import DownloadStatus


def _get_recipe(app, recipe_id: str):
    return next(r for r in app.state.recipe_snapshot.recipes if r.id == recipe_id)


def _seed_completed_download(app, settings, recipe_id: str, variant_name: str) -> Path:
    dest = settings.models_dir / recipe_id / variant_name
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "config.json").write_text("{}")
    (dest / "model.safetensors").write_bytes(b"x")
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Download(
            id=uuid.uuid4().hex, recipe_id=recipe_id, variant_name=variant_name,
            source="hf", repo_id="seed", dest_path=str(dest), status=DownloadStatus.COMPLETED,
            fail_reason=None, retry_count=0, bytes_done=1, bytes_total=1,
            hf_token_encrypted=None, created_at=now, updated_at=now,
        ))
        db.commit()
    return dest


def test_resolve_image_tag_uses_default_when_higher(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.26.0")
    app = make_app()
    settings = Settings()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    assert service.resolve_image_tag(settings, variant) == "vllm/vllm-openai:v0.26.0"


def test_resolve_image_tag_lifts_to_recipe_minimum(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.9.2")
    app = make_app()
    settings = Settings()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    expected = max((settings.vllm_default_version, variant.min_vllm_version),
                   key=lambda v: tuple(int(p) for p in v.split(".")))
    assert service.resolve_image_tag(settings, variant) == f"vllm/vllm-openai:v{expected}"


def test_resolve_image_tag_lifts_to_variant_minimum(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.26.0")
    app = make_app()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    variant = variant.model_copy(update={"min_vllm_version": "0.30.0"})
    assert service.resolve_image_tag(Settings(), variant) == "vllm/vllm-openai:v0.30.0"


def test_resolve_image_tag_no_floor_uses_default(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.26.0")
    app = make_app()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    variant = variant.model_copy(update={"min_vllm_version": None})
    assert service.resolve_image_tag(Settings(), variant) == "vllm/vllm-openai:v0.26.0"


def test_resolve_image_tag_override_wins(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_IMAGE_OVERRIDE", "vllm-webui-stub:test")
    app = make_app()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    assert service.resolve_image_tag(Settings(), variant) == "vllm-webui-stub:test"


def test_api_key_is_passed_by_environment_so_process_listings_never_show_it(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/models/qwen/qwen3.5-4b/default",
        served_model_name="m", overrides=service_overrides.Overrides(),
    )
    assert not any("api-key" in tok for tok in command)
    environment = service.build_environment(
        recipe, recipe.variants[0], "-frXYZ", {"VLLM_API_KEY": "spoofed"}
    )
    assert environment["VLLM_API_KEY"] == "-frXYZ"


def test_build_command_applies_overrides(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0]
    command = service.build_command(
        recipe, variant, "/models/qwen/qwen3.5-4b/default",
        served_model_name="my-model",
        overrides=service_overrides.Overrides(
            params={"max_model_len": 8192, "gpu_memory_utilization": 0.8},
            extra_args=["--dtype", "bfloat16"],
        ),
    )
    assert command[:2] == ["--model", "/models/qwen/qwen3.5-4b/default"]
    assert command[command.index("--served-model-name") + 1] == "my-model"
    assert command[command.index("--max-model-len") + 1] == "8192"
    assert command[command.index("--gpu-memory-utilization") + 1] == "0.8"
    assert command[command.index("--port") + 1] == "8000"
    assert command[-2:] == ["--dtype", "bfloat16"]
    assert command.count("--max-model-len") == 1


def test_build_command_never_emits_startup_timeout(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/m", served_model_name="m",
        overrides=service_overrides.Overrides(startup_timeout_minutes=90),
    )
    assert not any("startup" in tok or tok == "90" for tok in command)


def test_build_command_override_replaces_existing_flag(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0].model_copy(
        update={"extra_args": [*recipe.variants[0].extra_args, "--max-model-len", "2048"]}
    )
    command = service.build_command(
        recipe, variant, "/models/qwen/qwen3.5-4b/default",
        served_model_name="my-model",
        overrides=service_overrides.Overrides(params={"max_model_len": 8192}),
    )
    assert command.count("--max-model-len") == 1
    assert command[command.index("--max-model-len") + 1] == "8192"


def test_build_command_no_overrides_uses_recipe_args(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0]
    command = service.build_command(
        recipe, variant, "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
    )
    assert "--gpu-memory-utilization" not in command


def test_build_command_applies_fitted_utilization_when_unset(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
        fitted_gpu_memory_utilization=0.58,
    )
    assert command[command.index("--gpu-memory-utilization") + 1] == "0.58"


def test_build_command_user_utilization_beats_fitted(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(params={"gpu_memory_utilization": 0.3}),
        fitted_gpu_memory_utilization=0.58,
    )
    assert command.count("--gpu-memory-utilization") == 1
    assert command[command.index("--gpu-memory-utilization") + 1] == "0.3"


def test_build_command_recipe_utilization_beats_fitted(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0].model_copy(
        update={"extra_args": [*recipe.variants[0].extra_args, "--gpu-memory-utilization", "0.5"]}
    )
    command = service.build_command(
        recipe, variant, "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
        fitted_gpu_memory_utilization=0.58,
    )
    assert command.count("--gpu-memory-utilization") == 1
    assert command[command.index("--gpu-memory-utilization") + 1] == "0.5"


def test_build_command_enables_reasoning_parser_by_default(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
    )
    assert command[command.index("--reasoning-parser") + 1] == "qwen3"


def test_build_command_user_reasoning_parser_not_duplicated(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(extra_args=["--reasoning-parser", "deepseek_r1"]),
    )
    assert command.count("--reasoning-parser") == 1
    assert command[command.index("--reasoning-parser") + 1] == "deepseek_r1"


def test_build_command_without_reasoning_feature_adds_nothing(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b").model_copy(update={"features": {}})
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
    )
    assert "--reasoning-parser" not in command


def test_build_command_skips_reasoning_feature_needing_more_than_parser(make_app):
    app = make_app()
    base = _get_recipe(app, "qwen/qwen3.5-4b")
    feature = base.features["reasoning"].model_copy(
        update={"args": ["--reasoning-parser-plugin", "p.py", "--reasoning-parser", "nano_v3"]}
    )
    recipe = base.model_copy(update={"features": {"reasoning": feature}})
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
    )
    assert "--reasoning-parser" not in command


KWARGS_FLAG = "--default-chat-template-kwargs"


def _variant_thinking(recipe, thinking_default):
    return recipe.variants[0].model_copy(update={"thinking_default": thinking_default})


def test_build_command_tells_parser_when_the_model_does_not_think_by_default(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")

    def build(*extra_args):
        return service.build_command(
            recipe, _variant_thinking(recipe, False), "/models/x", served_model_name="x",
            overrides=service_overrides.Overrides(extra_args=list(extra_args)),
        )

    command = build()
    assert json.loads(command[command.index(KWARGS_FLAG) + 1]) == {"enable_thinking": False}
    assert build(KWARGS_FLAG, '{"a": 1}').count(KWARGS_FLAG) == 1
    assert build(KWARGS_FLAG + '={"a": 1}').count(KWARGS_FLAG) == 0
    assert build(KWARGS_FLAG + ".a", "1").count(KWARGS_FLAG) == 0
    assert KWARGS_FLAG not in build("--reasoning-parser", "deepseek_r1")


@pytest.mark.parametrize("thinking_default", [True, None])
def test_build_command_leaves_thinking_and_unknown_models_alone(make_app, thinking_default):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, _variant_thinking(recipe, thinking_default), "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(),
    )
    assert KWARGS_FLAG not in command


def test_build_command_user_reasoning_parser_equals_form_not_duplicated(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    command = service.build_command(
        recipe, recipe.variants[0], "/models/x", served_model_name="x",
        overrides=service_overrides.Overrides(extra_args=["--reasoning-parser=deepseek_r1"]),
    )
    assert "--reasoning-parser" not in command
    assert "--reasoning-parser=deepseek_r1" in command


def test_precheck_happy_path(make_app, monkeypatch, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, recipe.variants[0].name)
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.ok is True
    assert result.model_ready is True
    assert result.gpu_indices == [0]
    assert result.gpu_name == settings.mock_gpu_name
    assert result.port == settings.deploy_port_min
    assert result.error_key is None


def test_precheck_model_not_ready_is_not_an_error(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.model_ready is False
    assert result.ok is True


def test_precheck_vram_insufficient(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_GB", "1")
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.ok is False
    assert result.error_key == errors.VRAM_INSUFFICIENT
    assert result.error_params["required_gb"] == recipe.variants[0].vram_minimum_gb
    assert result.error_params["free_gb"] == 1.0


def test_precheck_port_conflict_from_requested(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: {9000})
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name, port_override=9000)
    assert result.ok is False
    assert result.error_key == errors.PORT_CONFLICT
    assert result.error_params == {"port": 9000}


def test_precheck_excludes_ports_of_active_deployments(make_app, monkeypatch):
    from app.db.models import Deployment
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Deployment(
            id="d1", recipe_id="x", variant_name="v", model_path="/m", port=8100,
            served_model_name="x", engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted="e", container_id=None, container_name=None,
            image_tag="t", status=DeploymentStatus.RUNNING, error_key=None, error_params=None,
            created_at=now, updated_at=now,
        ))
        db.commit()
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.port == 8101


def _seed_row(app, **overrides) -> str:
    now = int(time.time())
    fields = dict(
        id=uuid.uuid4().hex, recipe_id="qwen/qwen3.5-4b", variant_name="default",
        model_path="/m", port=8100, served_model_name="x", engine_overrides=None,
        gpu_indices="[0]", api_key_encrypted="e", container_id=None,
        container_name=None, image_tag="t", status=DeploymentStatus.RUNNING, error_key=None,
        error_params=None, created_at=now, updated_at=now,
    )
    fields.update(overrides)
    with app.state.session_factory() as db:
        db.add(Deployment(**fields))
        db.commit()
    return fields["id"]


def test_precheck_counts_failed_row_holding_a_container_as_occupied(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    _seed_row(app, status=DeploymentStatus.FAILED, port=8100, container_id="c1")
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.port == 8101


def test_precheck_ignores_settled_row_without_container(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    _seed_row(app, status=DeploymentStatus.STOPPED, port=8100, container_id=None)
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.port == 8100


def test_precheck_fails_explicitly_when_docker_unreachable(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")

    def _boom():
        raise service.DockerUnavailableError("cannot connect to docker daemon")

    monkeypatch.setattr(service, "_docker_used_ports", _boom)
    monkeypatch.setattr(service, "_docker_used_container_names", _boom)
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, recipe.variants[0].name)
    assert result.ok is False
    assert result.error_key == errors.DOCKER_UNAVAILABLE
    assert result.port is None


def test_precheck_port_conflict_names_the_occupying_deployment(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    _seed_row(app, status=DeploymentStatus.RUNNING, port=8100, served_model_name="other-model")
    with app.state.session_factory() as db:
        result = service.precheck(
            db, settings, recipe, recipe.variants[0].name, port_override=8100
        )
    assert result.error_key == errors.PORT_CONFLICT
    assert result.error_params == {"port": 8100, "occupied_by": "other-model"}


def test_precheck_container_name_conflict_names_the_occupying_deployment(
    make_app, monkeypatch
):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0]
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    taken = service.container_name_for(variant.model_id)
    _seed_row(
        app, status=DeploymentStatus.RUNNING, port=9999, container_name=taken,
        served_model_name="other-model",
    )
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, variant.name)
    assert result.error_key == errors.CONTAINER_NAME_CONFLICT
    assert result.error_params == {"name": taken, "occupied_by": "other-model"}


def test_precheck_reports_container_name_conflict(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0]
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    taken = service.container_name_for(variant.model_id)
    _seed_row(app, status=DeploymentStatus.RUNNING, port=9999, container_name=taken)
    with app.state.session_factory() as db:
        result = service.precheck(db, settings, recipe, variant.name)
    assert result.ok is False
    assert result.error_key == errors.CONTAINER_NAME_CONFLICT
    assert result.error_params["name"] == taken


def test_precheck_excludes_own_container_name_when_rebuilding(make_app, monkeypatch):
    app = make_app()
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0]
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    own = service.container_name_for(variant.model_id)
    dep_id = _seed_row(app, status=DeploymentStatus.FAILED, container_id="c1", container_name=own)
    with app.state.session_factory() as db:
        result = service.precheck(
            db, settings, recipe, variant.name, exclude_deployment_id=dep_id
        )
    assert result.ok is True


def test_precheck_edit_mode_ignores_own_container_on_docker_side(make_app, monkeypatch):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    variant = recipe.variants[0]
    own = service.container_name_for(variant.model_id)
    monkeypatch.setattr(service, "_docker_used_ports", lambda: {8100})
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: {own})
    dep_id = _seed_row(app, container_id="c1", container_name=own, port=8100)
    with app.state.session_factory() as db:
        result = service.precheck(
            db, Settings(), recipe, variant.name, port_override=8100,
            exclude_deployment_id=dep_id,
        )
    assert result.ok is True
    assert result.port == 8100


def _edit_precheck(app, monkeypatch, gpu_procs, args, status=DeploymentStatus.RUNNING, **kw):
    from app.hardware import processes

    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    monkeypatch.setattr(service, "_docker_image_present", lambda tag: True)
    monkeypatch.setattr(processes, "gpu_process_memory", lambda s: gpu_procs)
    monkeypatch.setattr(processes, "_container_pids_and_args", lambda cid: ({42}, args))
    dep_id = _seed_row(app, status=status, container_id="c1")
    with app.state.session_factory() as db:
        return service.precheck(
            db, settings, recipe, recipe.variants[0].name, exclude_deployment_id=dep_id, **kw
        )


def test_precheck_edit_mode_excludes_own_measured_vram(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "20")
    app = make_app()
    result = _edit_precheck(
        app, monkeypatch, {0: {42: 20 * 1024}}, [],
        overrides=service_overrides.Overrides(params={"gpu_memory_utilization": 0.9}),
    )
    assert result.ok is True
    assert result.gpu_indices == [0]
    assert result.vram_free_gb == 24.0
    assert result.warnings == []


def test_precheck_edit_mode_falls_back_to_allocated_vram(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "20")
    app = make_app()
    result = _edit_precheck(app, monkeypatch, None, ["--gpu-memory-utilization", "0.85"])
    assert result.ok is True
    assert result.vram_free_gb == 24.0


def test_precheck_stopped_deployment_does_not_subtract(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "20")
    app = make_app()
    result = _edit_precheck(
        app, monkeypatch, {0: {42: 20 * 1024}}, [], status=DeploymentStatus.STOPPED
    )
    assert result.error_key == errors.VRAM_INSUFFICIENT


def test_precheck_without_deployment_id_counts_everything(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "20")
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    with app.state.session_factory() as db:
        result = service.precheck(db, Settings(), recipe, recipe.variants[0].name)
    assert result.error_key == errors.VRAM_INSUFFICIENT


def _make_deploy_app(make_app, stub_image, tmp_path, **env):
    return make_app(
        VLLM_IMAGE_OVERRIDE=stub_image, DEPLOY_HEALTH_POLL_SECONDS="0.2",
        MODELS_DIR=str(tmp_path / "models"), **env
    )


async def _wait_terminal(app, deployment_id: str, timeout: float = 45.0) -> str:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        await asyncio.sleep(0.2)
        with app.state.session_factory() as db:
            status = db.get(Deployment, deployment_id).status
        if status in service.SETTLED_STATUSES | {DeploymentStatus.RUNNING}:
            return status
    return status


async def _wait_status(app, deployment_id: str, target: str, timeout: float = 30.0) -> bool:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        with app.state.session_factory() as db:
            row = db.get(Deployment, deployment_id)
            if row.status == target:
                return True
            if row.status in service.SETTLED_STATUSES | {DeploymentStatus.RUNNING}:
                return False
        await asyncio.sleep(0.1)
    return False


def test_deploy_happy_path_reaches_running(
    make_app, monkeypatch, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            assert row.status == DeploymentStatus.PENDING
            dep_id = row.id
        return dep_id, await _wait_terminal(app, dep_id)

    dep_id, status = asyncio.run(scenario())
    assert status == DeploymentStatus.RUNNING
    with app.state.session_factory() as db:
        row = db.get(Deployment, dep_id)
    assert row.container_id is not None
    container = docker_client.containers.get(row.container_id)
    assert container.labels["deployment-id"] == dep_id
    assert container.labels["managed-by"] == TEST_MANAGED_LABEL


def test_deploy_precheck_failure_creates_failed_row_without_container(
    make_app, monkeypatch, stub_image, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default"
        ))
    assert row.status == DeploymentStatus.FAILED
    assert row.error_key == errors.MODEL_FILES_MISSING
    assert row.container_id is None


def test_find_model_path_rejects_completed_download_with_missing_shards(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    dest = _seed_completed_download(app, settings, "qwen/qwen3.5-4b", "default")
    with app.state.session_factory() as db:
        assert service.find_model_path(db, "qwen/qwen3.5-4b", "default") == str(dest)
    (dest / "model.safetensors.index.json").write_text(
        '{"weight_map": {"a": "model.safetensors", "b": "model-2.safetensors"}}'
    )
    with app.state.session_factory() as db:
        assert service.find_model_path(db, "qwen/qwen3.5-4b", "default") is None


def test_default_served_model_name_drops_repo_owner():
    assert service.default_served_model_name("Qwen/Qwen3.5-4B") == "Qwen3.5-4B"
    assert (
        service.default_served_model_name("nvidia/DeepSeek-R1-0528-NVFP4-v2")
        == "DeepSeek-R1-0528-NVFP4-v2"
    )
    assert service.default_served_model_name("my-model") == "my-model"


def test_create_deployment_defaults_served_model_name_from_model_id(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default"
        ))
    assert row.served_model_name == "Qwen3.5-4B"


def test_create_deployment_keeps_explicit_served_model_name(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default",
            served_model_name="my/custom-name",
        ))
    assert row.served_model_name == "my/custom-name"


@pytest.mark.production_container_names
def test_container_name_for_normalizes_model_name():
    assert (
        service.container_name_for("arcee-ai/Trinity-Large-Thinking-NVFP4")
        == "vllm-arcee-ai-trinity-large-thinking-nvfp4"
    )
    assert (
        service.container_name_for("deepseek-ai/DeepSeek-V3.1")
        == "vllm-deepseek-ai-deepseek-v3-1"
    )
    assert service.container_name_for("my-model") == "vllm-my-model"
    assert service.container_name_for("///") == "vllm-unnamed"


def test_deploy_container_name_conflict_creates_failed_row(make_app, monkeypatch, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    variant = next(v for v in recipe.variants if v.name == "default")
    taken = service.container_name_for(variant.model_id)
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Deployment(
            id="existing", recipe_id=recipe.id, variant_name="default", model_path="/m",
            port=8100, served_model_name=variant.model_id, engine_overrides=None,
            gpu_indices="[0]", api_key_encrypted="e", container_id=None,
            container_name=taken, image_tag="t", status=DeploymentStatus.RUNNING,
            error_key=None, error_params=None, created_at=now, updated_at=now,
        ))
        db.commit()
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default",
            served_model_name="a-totally-different-served-name",
        ))
    assert row.status == DeploymentStatus.FAILED
    assert row.error_key == errors.CONTAINER_NAME_CONFLICT
    assert taken in row.error_params
    assert row.container_id is None


def test_deploy_port_conflict_at_container_start(
    make_app, monkeypatch, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")
    blocker = socket.socket()
    blocker.bind(("0.0.0.0", 0))
    blocker.listen(1)
    blocked_port = blocker.getsockname()[1]
    try:
        async def scenario():
            with app.state.session_factory() as db:
                row = await service.create_deployment(
                    db, app.state.session_factory, settings, recipe, "default",
                    port=blocked_port,
                )
                dep_id = row.id
            return dep_id, await _wait_terminal(app, dep_id)

        dep_id, status = asyncio.run(scenario())
    finally:
        blocker.close()
    assert status == DeploymentStatus.FAILED
    with app.state.session_factory() as db:
        row = db.get(Deployment, dep_id)
    assert row.error_key == errors.PORT_CONFLICT
    assert '"port"' in row.error_params


def test_cancel_during_checking_health_removes_container(
    make_app, monkeypatch, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "test/stub-slow")
    _seed_completed_download(app, settings, recipe.id, "default")

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default"
            )
            dep_id = row.id
        assert await _wait_status(app, dep_id, DeploymentStatus.CHECKING_HEALTH)
        with app.state.session_factory() as db:
            canceled = await service.cancel(db, settings, dep_id)
        return dep_id, canceled.status

    dep_id, status = asyncio.run(scenario())
    assert status == DeploymentStatus.STOPPED
    remaining = docker_client.containers.list(
        all=True, filters={"label": f"deployment-id={dep_id}"}
    )
    assert remaining == []


def test_retry_failed_deployment_with_new_port(
    make_app, monkeypatch, docker_client, stub_image, clean_containers, tmp_path
):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: {9100})

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, "default", port=9100
            )
            dep_id = row.id
            assert row.status == DeploymentStatus.FAILED
            assert row.error_key == errors.PORT_CONFLICT
        monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
        with app.state.session_factory() as db:
            retried = await service.retry(
                db, app.state.session_factory, settings, recipe, dep_id, port=9101
            )
            assert retried.status == DeploymentStatus.PENDING
        return dep_id, await _wait_terminal(app, dep_id)

    dep_id, status = asyncio.run(scenario())
    assert status == DeploymentStatus.RUNNING


def test_retry_after_portless_vram_failure_allocates_real_port(
    make_app, monkeypatch, docker_client, stub_image, clean_containers, tmp_path
):
    monkeypatch.setenv("MOCK_GPU_VRAM_GB", "1")
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, "default")

    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default"
        ))
        dep_id = row.id
        assert row.status == DeploymentStatus.FAILED
        assert row.error_key == errors.VRAM_INSUFFICIENT
        assert row.port == 0

    monkeypatch.setenv("MOCK_GPU_VRAM_GB", "24")
    settings = Settings()

    async def scenario():
        with app.state.session_factory() as db:
            retried = await service.retry(
                db, app.state.session_factory, settings, recipe, dep_id
            )
            assert retried.status == DeploymentStatus.PENDING
            assert retried.port == settings.deploy_port_min
        return await _wait_terminal(app, dep_id)

    status = asyncio.run(scenario())
    assert status == DeploymentStatus.RUNNING


def test_retry_clears_previous_smoke_result(make_app, monkeypatch):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    monkeypatch.setattr(service, "_docker_image_present", lambda tag: True)
    dep_id = _seed_row(
        app, status=DeploymentStatus.FAILED,
        smoke_result='{"ok": true, "latency_ms": 34504, "ran_at": 1}',
    )

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.retry(db, app.state.session_factory, Settings(), recipe, dep_id)
            return row.status, row.smoke_result

    status, smoke = asyncio.run(scenario())
    assert status == DeploymentStatus.FAILED
    assert smoke is None


def test_retry_rejects_active_deployment(make_app, stub_image, tmp_path):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    now = int(time.time())
    with app.state.session_factory() as db:
        db.add(Deployment(
            id="active1", recipe_id=recipe.id, variant_name="default", model_path="/m",
            port=8100, served_model_name="x", engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted="e", container_id=None, container_name=None,
            image_tag="t", status=DeploymentStatus.CHECKING_HEALTH,
            error_key=None, error_params=None,
            created_at=now, updated_at=now,
        ))
        db.commit()

        async def scenario():
            import pytest as pt
            with pt.raises(service.InvalidStateError):
                await service.retry(
                    db, app.state.session_factory, settings, recipe, "active1"
                )

        asyncio.run(scenario())


def test_delete_failed_deployment(make_app, stub_image, tmp_path):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default"
        ))
        dep_id = row.id

        async def scenario():
            await service.delete(db, settings, dep_id)

        asyncio.run(scenario())
        assert db.get(Deployment, dep_id) is None


def test_delete_publishes_deleted_terminal_to_subscribers(make_app, stub_image, tmp_path):
    app = _make_deploy_app(make_app, stub_image, tmp_path)
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default"
        ))
        dep_id = row.id

        async def scenario():
            queue = streams.register(dep_id)
            initial = {
                "status": DeploymentStatus.CHECKING_HEALTH, "error_key": None,
                "error_params": None, "log": None,
            }
            await service.delete(db, settings, dep_id)
            return [line async for line in streams.subscribe(dep_id, queue, initial)]

        lines = asyncio.run(asyncio.wait_for(scenario(), timeout=2))
        assert '"checking_health"' in lines[0]
        assert '"deleted"' in lines[-1]
        assert streams._subscribers.get(dep_id, []) == []
        assert db.get(Deployment, dep_id) is None


def test_create_deployment_spawns_supervisor(make_app, monkeypatch, tmp_path):
    from app.deployments import supervisor as sup_mod
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    _seed_completed_download(app, settings, recipe.id, recipe.variants[0].name)
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())

    async def _noop_deploy(self):
        return False

    monkeypatch.setattr(sup_mod.DeploymentSupervisor, "_deploy", _noop_deploy)

    async def scenario():
        monkeypatch.setattr(sup_mod.docker_ops, "make_client", lambda: object())
        with app.state.session_factory() as db:
            row = await service.create_deployment(
                db, app.state.session_factory, settings, recipe, recipe.variants[0].name
            )
        sup = sup_mod.get(row.id)
        assert sup is not None
        await asyncio.wait_for(sup.settled.wait(), timeout=5.0)
        return row.id

    dep_id = asyncio.run(scenario())
    assert dep_id


def test_stop_without_supervisor_falls_back_to_direct(make_app, monkeypatch):
    import uuid as _uuid

    from app.deployments import docker_ops
    app = make_app()
    settings = Settings()
    now = int(time.time())
    dep_id = _uuid.uuid4().hex
    with app.state.session_factory() as db:
        db.add(Deployment(
            id=dep_id, recipe_id="x", variant_name="v", model_path="/m", port=8100,
            served_model_name="x", engine_overrides=None, gpu_indices="[0]",
            api_key_encrypted="e", container_id="cid-1", container_name=None,
            image_tag="t", status=DeploymentStatus.RUNNING, error_key=None, error_params=None,
            created_at=now, updated_at=now,
        ))
        db.commit()
    stopped: list = []
    monkeypatch.setattr(docker_ops, "make_client", lambda: object())
    monkeypatch.setattr(
        docker_ops, "stop_container",
        lambda cli, cid, timeout=30: stopped.append(cid),
    )

    async def scenario():
        with app.state.session_factory() as db:
            row = await service.stop(db, settings, dep_id)
            return row.status

    assert asyncio.run(scenario()) == DeploymentStatus.STOPPED
    assert stopped == ["cid-1"]


def test_build_environment_variant_overrides_base(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    recipe = recipe.model_copy(update={"base_env": {"A": "1", "B": "2"}})
    variant = recipe.variants[0].model_copy(update={"extra_env": {"B": "3", "C": "4"}})
    env = service.build_environment(recipe, variant, "sk")
    assert env == {"A": "1", "B": "3", "C": "4", "VLLM_API_KEY": "sk"}
    env["Z"] = "9"
    assert recipe.base_env == {"A": "1", "B": "2"}


def _record_update_config_calls(monkeypatch):
    calls: list = []

    async def _stop(db, settings, deployment_id):
        calls.append("stop")
        row = db.get(Deployment, deployment_id)
        row.status = DeploymentStatus.STOPPED
        db.commit()
        return row

    async def _retry(db, session_factory, settings, recipe, deployment_id, **kwargs):
        calls.append(("retry", kwargs))
        return db.get(Deployment, deployment_id)

    monkeypatch.setattr(service, "stop", _stop)
    monkeypatch.setattr(service, "retry", _retry)
    return calls


def test_update_config_running_stops_then_rebuilds(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.RUNNING, container_id="cid-1")
    calls = _record_update_config_calls(monkeypatch)
    new = service_overrides.Overrides(params={"max_model_len": 4096})

    async def scenario():
        with app.state.session_factory() as db:
            await service.update_config(
                db, app.state.session_factory, Settings(), _get_recipe(app, "qwen/qwen3.5-4b"),
                dep_id, port=None, served_model_name="y", overrides=new,
            )

    asyncio.run(scenario())
    assert calls == [
        "stop", ("retry", {"port": None, "served_model_name": "y", "overrides": new}),
    ]


def test_update_config_stopped_goes_straight_to_retry(make_app, monkeypatch):
    app = make_app()
    dep_id = _seed_row(app, status=DeploymentStatus.STOPPED)
    calls = _record_update_config_calls(monkeypatch)

    async def scenario():
        with app.state.session_factory() as db:
            await service.update_config(
                db, app.state.session_factory, Settings(), _get_recipe(app, "qwen/qwen3.5-4b"),
                dep_id, port=None, served_model_name=None,
                overrides=service_overrides.Overrides(),
            )

    asyncio.run(scenario())
    assert [c if isinstance(c, str) else c[0] for c in calls] == ["retry"]


def test_resolve_image_tag_uses_chosen_tag(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.26.0")
    app = make_app()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    assert (
        service.resolve_image_tag(Settings(), variant, "v0.27.1") == "vllm/vllm-openai:v0.27.1"
    )


def test_resolve_image_tag_override_beats_chosen_tag(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_IMAGE_OVERRIDE", "vllm-webui-stub:test")
    app = make_app()
    variant = _get_recipe(app, "qwen/qwen3.5-4b").variants[0]
    assert service.resolve_image_tag(Settings(), variant, "v0.27.1") == "vllm-webui-stub:test"


def test_build_environment_merges_user_env_over_recipe(make_app):
    app = make_app()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b").model_copy(
        update={"base_env": {"A": "recipe", "B": "recipe"}}
    )
    env = service.build_environment(
        recipe, recipe.variants[0], "sk", {"B": "user", "C": "user"}
    )
    assert env == {"A": "recipe", "B": "user", "C": "user", "VLLM_API_KEY": "sk"}


def test_engine_images_lists_default_and_local_versions(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.25.0")
    make_app()
    monkeypatch.setattr(
        service, "_docker_local_image_tags",
        lambda repo: {"v0.26.0", "v0.10.1", "latest", "v0.25.0", "v0.27.0rc1"},
    )
    result = service.engine_images(Settings(), min_version="0.20.0")
    assert result.default_tag == "v0.25.0"
    assert [(i.tag, i.default, i.present) for i in result.images] == [
        ("v0.26.0", False, True), ("v0.25.0", True, True),
    ]


def test_engine_images_default_lifted_to_minimum_and_marked_absent(make_app, monkeypatch):
    monkeypatch.setenv("VLLM_DEFAULT_VERSION", "0.25.0")
    make_app()
    monkeypatch.setattr(service, "_docker_local_image_tags", lambda repo: set())
    result = service.engine_images(Settings(), min_version="0.30.0")
    assert result.default_tag == "v0.30.0"
    assert [(i.tag, i.default, i.present) for i in result.images] == [("v0.30.0", True, False)]


def test_engine_images_docker_unreachable_still_lists_default(make_app, monkeypatch):
    make_app()
    monkeypatch.setattr(service, "_docker_local_image_tags", lambda repo: None)
    result = service.engine_images(Settings(), min_version=None)
    assert len(result.images) == 1 and result.images[0].present is False


def _precheck(app, monkeypatch, overrides=None, image_present=True):
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    monkeypatch.setattr(service, "_docker_used_ports", lambda: set())
    monkeypatch.setattr(service, "_docker_used_container_names", lambda: set())
    monkeypatch.setattr(service, "_docker_image_present", lambda tag: image_present)
    with app.state.session_factory() as db:
        return service.precheck(db, settings, recipe, "default", overrides=overrides)


def test_precheck_honours_chosen_image_tag(make_app, monkeypatch):
    app = make_app()
    result = _precheck(app, monkeypatch, service_overrides.Overrides(image_tag="v0.27.0"))
    assert result.image_tag == "vllm/vllm-openai:v0.27.0"


def test_precheck_warns_when_image_not_local(make_app, monkeypatch):
    app = make_app()
    result = _precheck(app, monkeypatch, image_present=False)
    assert result.ok is True
    assert [w.key for w in result.warnings] == [i18n_keys.DEPLOY_WARNING_IMAGE_NOT_LOCAL]
    assert result.warnings[0].params == {"tag": result.image_tag}


def test_precheck_no_warnings_when_image_local_and_util_unset(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "12")
    app = make_app()
    assert _precheck(app, monkeypatch).warnings == []


def test_precheck_warns_when_utilization_exceeds_free_vram(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "12")
    app = make_app()
    result = _precheck(
        app, monkeypatch, service_overrides.Overrides(params={"gpu_memory_utilization": 0.9})
    )
    assert result.ok is True
    assert [w.key for w in result.warnings] == [i18n_keys.DEPLOY_WARNING_VRAM_OVER_FREE]
    assert result.warnings[0].params == {
        "gpu": 0, "need_gb": 21.6, "free_gb": 12.0, "suggested": 0.45,
    }


def test_precheck_no_vram_warning_when_utilization_fits(make_app, monkeypatch):
    monkeypatch.setenv("MOCK_GPU_VRAM_USED_GB", "12")
    app = make_app()
    result = _precheck(
        app, monkeypatch, service_overrides.Overrides(params={"gpu_memory_utilization": 0.4})
    )
    assert result.warnings == []


def test_create_deployment_records_chosen_image_tag(make_app, tmp_path):
    app = make_app(MODELS_DIR=str(tmp_path / "models"))
    settings = Settings()
    recipe = _get_recipe(app, "qwen/qwen3.5-4b")
    with app.state.session_factory() as db:
        row = asyncio.run(service.create_deployment(
            db, app.state.session_factory, settings, recipe, "default",
            overrides=service_overrides.Overrides(image_tag="v0.27.0"),
        ))
    assert row.image_tag == "vllm/vllm-openai:v0.27.0"


@pytest.mark.parametrize(
    "recipe_flag",
    [["--served-model-name", "org/other"], ["--served-model-name=org/other"],
     ["--served_model_name", "org/other", "alias"]],
)
def test_build_command_ui_served_name_wins_over_the_recipe(make_app, recipe_flag):
    recipe = _get_recipe(make_app(), "qwen/qwen3.5-4b")
    recipe = recipe.model_copy(update={"base_args": [*recipe_flag, "--trust-remote-code"]})
    command = service.build_command(
        recipe, recipe.variants[0], "/m", served_model_name="mine",
        overrides=service_overrides.Overrides(),
    )
    assert service_overrides.flag_value(command, "--served-model-name") == "mine"
    assert not any("other" in tok or tok == "alias" for tok in command)
    assert "--trust-remote-code" in command


def _duplicated_utilization(recipe):
    variant = recipe.variants[0].model_copy(update={"extra_args": [
        "--gpu-memory-utilization", "0.9", "--block-size", "64",
        "--gpu_memory_utilization=0.95",
    ]})
    return recipe.model_copy(update={"variants": [variant]}), variant


def test_build_command_override_replaces_every_occurrence(make_app):
    recipe, variant = _duplicated_utilization(_get_recipe(make_app(), "qwen/qwen3.5-4b"))
    command = service.build_command(
        recipe, variant, "/m", served_model_name="m",
        overrides=service_overrides.Overrides(params={"gpu_memory_utilization": 0.5}),
    )
    assert "0.9" not in command and "--gpu_memory_utilization=0.95" not in command
    assert command[command.index("--gpu-memory-utilization") + 1] == "0.5"
    assert command[command.index("--block-size") + 1] == "64"


def test_explicit_utilization_matches_the_value_vllm_applies(make_app):
    recipe, variant = _duplicated_utilization(_get_recipe(make_app(), "qwen/qwen3.5-4b"))
    assert service._explicit_gpu_utilization(
        recipe, variant, service_overrides.Overrides()
    ) == 0.95


@pytest.mark.parametrize(
    "extra_args",
    [["--reasoning_parser", "custom"], ["--reasoning_parser=custom"]],
)
def test_underscore_reasoning_parser_suppresses_the_recipe_default(make_app, extra_args):
    recipe = _get_recipe(make_app(), "qwen/qwen3.5-4b")
    assert service.default_reasoning_args(recipe, recipe.variants[0])
    command = service.build_command(
        recipe, recipe.variants[0], "/m", served_model_name="m",
        overrides=service_overrides.Overrides(extra_args=extra_args),
    )
    assert "--reasoning-parser" not in command


def test_underscore_template_kwargs_suppress_the_thinking_default(make_app):
    recipe = _get_recipe(make_app(), "qwen/qwen3.5-4b")
    variant = recipe.variants[0].model_copy(update={"thinking_default": False})
    command = service.build_command(
        recipe, variant, "/m", served_model_name="m",
        overrides=service_overrides.Overrides(
            extra_args=["--default_chat_template_kwargs.enable_thinking", "true"]
        ),
    )
    assert "--default-chat-template-kwargs" not in command
