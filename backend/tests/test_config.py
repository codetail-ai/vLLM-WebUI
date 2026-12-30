from pathlib import Path

from app.config import Settings, get_settings


def test_mock_gpu_defaults_to_false(monkeypatch):
    monkeypatch.delenv("MOCK_GPU", raising=False)
    assert Settings().mock_gpu is False


def test_mock_gpu_enabled_by_env(monkeypatch):
    monkeypatch.setenv("MOCK_GPU", "1")
    assert Settings().mock_gpu is True


def test_database_url_derived_from_data_dir(monkeypatch):
    monkeypatch.setenv("DATA_DIR", "/tmp/somewhere")
    settings = get_settings()
    assert settings.data_dir == Path("/tmp/somewhere")
    assert settings.database_url == "sqlite:////tmp/somewhere/app.db"


def test_recipes_file_default_and_env(monkeypatch):
    monkeypatch.delenv("RECIPES_FILE", raising=False)
    assert Settings().recipes_file == Path("../data/recipes/recipes-v2.json")
    monkeypatch.setenv("RECIPES_FILE", "/srv/data/recipes/recipes-v2.json")
    assert Settings().recipes_file == Path("/srv/data/recipes/recipes-v2.json")


def test_mock_model_downloads_defaults_to_false(monkeypatch):
    monkeypatch.delenv("MOCK_MODEL_DOWNLOADS", raising=False)
    assert Settings().mock_model_downloads is False


def test_mock_model_downloads_enabled_by_env(monkeypatch):
    monkeypatch.setenv("MOCK_MODEL_DOWNLOADS", "1")
    assert Settings().mock_model_downloads is True


def test_models_dir_default_and_env(monkeypatch):
    monkeypatch.delenv("MODELS_DIR", raising=False)
    assert Settings().models_dir == Path("data-dev/models")
    monkeypatch.setenv("MODELS_DIR", "/srv/models")
    assert Settings().models_dir == Path("/srv/models")


def test_deploy_settings_defaults(monkeypatch):
    for key in [
        "VLLM_IMAGE_REPO", "VLLM_DEFAULT_VERSION", "VLLM_IMAGE_OVERRIDE",
        "DEPLOY_PORT_MIN", "DEPLOY_PORT_MAX", "MODELS_VOLUME", "DOCKER_NETWORK",
        "DEPLOY_HEALTH_POLL_SECONDS",
    ]:
        monkeypatch.delenv(key, raising=False)
    settings = Settings()
    assert settings.vllm_image_repo == "vllm/vllm-openai"
    assert settings.vllm_default_version == "0.25.0"
    assert settings.vllm_image_override == ""
    assert settings.deploy_port_min == 8100
    assert settings.deploy_port_max == 8199
    assert settings.models_volume == ""
    assert settings.docker_network == ""
    assert settings.deploy_health_poll_seconds == 2.0


def test_deploy_settings_from_env(monkeypatch):
    monkeypatch.setenv("VLLM_IMAGE_OVERRIDE", "vllm-webui-stub:test")
    monkeypatch.setenv("MODELS_VOLUME", "vllm-webui-models")
    monkeypatch.setenv("DOCKER_NETWORK", "vllm-webui-net")
    monkeypatch.setenv("DEPLOY_HEALTH_POLL_SECONDS", "0.2")
    settings = Settings()
    assert settings.vllm_image_override == "vllm-webui-stub:test"
    assert settings.models_volume == "vllm-webui-models"
    assert settings.docker_network == "vllm-webui-net"
    assert settings.deploy_health_poll_seconds == 0.2


def test_deploy_health_timeout_default_and_env(monkeypatch, tmp_path):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    from app.config import Settings
    assert Settings().deploy_health_timeout_seconds == 1800
    monkeypatch.setenv("DEPLOY_HEALTH_TIMEOUT_SECONDS", "60")
    assert Settings().deploy_health_timeout_seconds == 60
