from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    mock_gpu: bool = False
    mock_gpu_name: str = "NVIDIA GeForce RTX 4090"
    mock_gpu_count: int = 1
    mock_gpu_vram_gb: float = 24.0
    mock_gpu_vram_used_gb: float = 0.0
    mock_gpu_utilization_pct: int = 35
    mock_gpu_temperature_c: int = 45
    mock_model_downloads: bool = False
    models_dir: Path = Path("data-dev/models")
    data_dir: Path = Path("data-dev")
    static_dir: Path = Path("web-dist")
    recipes_file: Path = Path("../data/recipes/recipes-v2.json")
    vllm_image_repo: str = "vllm/vllm-openai"
    vllm_default_version: str = "0.25.0"
    vllm_image_override: str = ""
    deploy_port_min: int = 8100
    deploy_port_max: int = 8199
    models_volume: str = ""
    docker_network: str = ""
    docker_managed_label: str = "vllm-webui"
    deploy_health_poll_seconds: float = 2.0
    deploy_stop_timeout_seconds: int = 30
    deploy_health_timeout_seconds: int = 1800
    session_ttl_hours: int = 168
    hf_token: str = ""
    modelscope_token: str = ""
    lifecycle_enabled: bool = True
    hardware_poll_seconds: float = 3.0
    hardware_stream_enabled: bool = True
    metrics_enabled: bool = True
    metrics_scrape_seconds: float = 15.0

    @property
    def database_url(self) -> str:
        return f"sqlite:///{self.data_dir / 'app.db'}"


def get_settings() -> Settings:
    return Settings()
