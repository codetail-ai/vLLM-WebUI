from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db.models import Deployment, Download
from app.deployments.statuses import DeploymentStatus
from app.models.statuses import DownloadStatus

BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_alembic_upgrade_head_creates_versioned_db(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))

    command.upgrade(cfg, "head")

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT version_num FROM alembic_version")).fetchall()
    assert len(rows) == 1


def test_migration_creates_settings_and_auth_sessions(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))

    command.upgrade(cfg, "head")

    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    tables = set(inspect(engine).get_table_names())
    assert {"settings", "auth_sessions"} <= tables


def test_create_app_binds_engine_to_data_dir(tmp_path, monkeypatch):
    from app.main import create_app

    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("STATIC_DIR", str(tmp_path / "none"))
    app = create_app()
    assert str(app.state.engine.url) == f"sqlite:///{tmp_path}/app.db"


def test_download_table_columns(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.db.base import Base

    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)

    with Session(engine) as db:
        row = Download(
            id="dl1",
            recipe_id="qwen/qwen3.5-4b",
            variant_name="default",
            source="hf",
            repo_id="Qwen/Qwen3.5-4B",
            dest_path="/data/models/qwen3.5-4b/default",
            status=DownloadStatus.PENDING,
            fail_reason=None,
            retry_count=0,
            bytes_done=0,
            bytes_total=0,
            hf_token_encrypted=None,
            created_at=1000,
            updated_at=1000,
        )
        db.add(row)
        db.commit()
        fetched = db.get(Download, "dl1")
        assert fetched.status == "pending"
        assert fetched.bytes_total == 0


def test_migration_adds_deployments_started_at(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    cols = {c["name"] for c in inspect(engine).get_columns("deployments")}
    assert "started_at" in cols


def test_migration_adds_downloads_fail_detail(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    inspector = inspect(engine)
    cols = {c["name"]: c for c in inspector.get_columns("downloads")}
    assert cols["fail_detail"]["nullable"] is True
    checks = {c["name"] for c in inspector.get_check_constraints("downloads")}
    assert "ck_downloads_status" in checks


def test_migration_adds_status_check_constraints(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    inspector = inspect(engine)
    for table, name in (
        ("downloads", "ck_downloads_status"),
        ("deployments", "ck_deployments_status"),
    ):
        assert name in {c["name"] for c in inspector.get_check_constraints(table)}
    assert {c["name"] for c in inspector.get_columns("deployments")} == {
        "id", "recipe_id", "variant_name", "model_path", "port", "served_model_name",
        "engine_overrides", "gpu_indices", "api_key_encrypted", "container_id",
        "container_name", "image_tag", "status", "error_key", "error_params",
        "started_at", "created_at", "updated_at",
        "failure_log", "failed_at", "smoke_result", "last_good_overrides",
        "fitted_gpu_memory_utilization",
    }
    nullable = {c["name"] for c in inspector.get_columns("deployments") if c["nullable"]}
    assert nullable == {
        "engine_overrides", "container_id", "container_name", "error_key",
        "error_params", "started_at", "failure_log", "failed_at", "smoke_result",
        "last_good_overrides", "fitted_gpu_memory_utilization",
    }


def test_failure_log_migration_downgrades_cleanly(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    command.downgrade(cfg, "c4e1a7d2b9f0")
    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    columns = {c["name"] for c in inspect(engine).get_columns("deployments")}
    assert columns.isdisjoint({"failure_log", "failed_at", "smoke_result"})


def test_last_good_overrides_migration_downgrades_cleanly(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    command.downgrade(cfg, "c4e7a2d91f30")
    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    inspector = inspect(engine)
    assert "last_good_overrides" not in {c["name"] for c in inspector.get_columns("deployments")}
    assert "ck_deployments_status" in {
        c["name"] for c in inspector.get_check_constraints("deployments")
    }


def test_migration_creates_custom_models(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    engine = create_engine(f"sqlite:///{tmp_path / 'app.db'}")
    cols = {c["name"]: c for c in inspect(engine).get_columns("custom_models")}
    assert set(cols) == {
        "id", "name", "source", "repo_id", "revision", "local_path",
        "context_length", "vram_reference_gb", "created_at",
    }
    assert cols["repo_id"]["nullable"] is True
    command.downgrade(cfg, "c4e7a2d91f30")
    assert "custom_models" not in inspect(engine).get_table_names()


def _deployment(status) -> Deployment:
    return Deployment(
        id="dep1", recipe_id="r", variant_name="v", model_path="/m", port=8100,
        served_model_name="x", engine_overrides=None, gpu_indices="[0]",
        api_key_encrypted="e", container_id=None, container_name=None, image_tag="t",
        status=status, error_key=None, error_params=None, started_at=None,
        created_at=1, updated_at=1,
    )


def _engine(tmp_path, name: str):
    from app.db.base import Base

    engine = create_engine(f"sqlite:///{tmp_path / name}")
    Base.metadata.create_all(engine)
    return engine


def test_deployment_status_check_rejects_unknown_value(tmp_path):
    with Session(_engine(tmp_path, "a.db")) as db:
        db.add(_deployment("cancelled"))
        with pytest.raises(IntegrityError):
            db.commit()


def test_deployment_status_check_rejects_deleted(tmp_path):
    with Session(_engine(tmp_path, "b.db")) as db:
        db.add(_deployment(DeploymentStatus.DELETED))
        with pytest.raises(IntegrityError):
            db.commit()


def test_download_status_check_rejects_unknown_value(tmp_path):
    with Session(_engine(tmp_path, "c.db")) as db:
        db.add(Download(
            id="dl1", recipe_id="r", variant_name="v", source="hf", repo_id="R",
            dest_path="/d", status="paused", fail_reason=None, retry_count=0,
            bytes_done=0, bytes_total=0, hf_token_encrypted=None,
            created_at=1, updated_at=1,
        ))
        with pytest.raises(IntegrityError):
            db.commit()


def test_migration_creates_benchmark_tables_matching_models(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "app" / "db" / "migrations"))
    command.upgrade(cfg, "head")
    migrated = inspect(create_engine(f"sqlite:///{tmp_path / 'app.db'}"))
    modeled = inspect(_engine(tmp_path, "models.db"))
    for table in ("benchmark_runs", "benchmark_cells"):
        assert {(c["name"], c["nullable"]) for c in migrated.get_columns(table)} == {
            (c["name"], c["nullable"]) for c in modeled.get_columns(table)
        }
    checks = {c["name"] for c in migrated.get_check_constraints("benchmark_runs")}
    assert "ck_benchmark_runs_status" in checks
    command.downgrade(cfg, "c4e7a2d91f30")
    after = set(inspect(create_engine(f"sqlite:///{tmp_path / 'app.db'}")).get_table_names())
    assert after.isdisjoint({"benchmark_runs", "benchmark_cells"})


def test_migrations_do_not_import_app_modules():
    import ast

    versions = BACKEND_DIR / "app" / "db" / "migrations" / "versions"
    offenders = []
    for path in sorted(versions.glob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom):
                names = [node.module or ""]
            elif isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            else:
                continue
            offenders += [(path.name, n) for n in names if n.split(".")[0] == "app"]
    assert offenders == []
