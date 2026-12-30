import ast
from pathlib import Path

import pytest

from app.deployments.docker_ops import ContainerState
from app.deployments.statuses import DeploymentStatus
from app.models.statuses import DownloadStatus

APP_DIR = Path(__file__).resolve().parents[1] / "app"


def test_deployment_status_wire_values():
    assert {s.name: s.value for s in DeploymentStatus} == {
        "PENDING": "pending",
        "PULLING_IMAGE": "pulling_image",
        "STARTING_CONTAINER": "starting_container",
        "CHECKING_HEALTH": "checking_health",
        "RUNNING": "running",
        "STOPPING": "stopping",
        "STOPPED": "stopped",
        "FAILED": "failed",
        "DELETED": "deleted",
    }


def test_download_status_wire_values():
    assert {s.name: s.value for s in DownloadStatus} == {
        "PENDING": "pending",
        "DOWNLOADING": "downloading",
        "AWAITING_TOKEN": "awaiting_token",
        "COMPLETED": "completed",
        "FAILED": "failed",
        "CANCELED": "canceled",
    }


def test_openapi_exposes_status_enums(client):
    schemas = client.get("/openapi.json").json()["components"]["schemas"]
    assert schemas["DeploymentStatus"]["enum"] == [s.value for s in DeploymentStatus]
    assert schemas["DownloadStatus"]["enum"] == [s.value for s in DownloadStatus]
    assert schemas["DeploymentStatus"]["type"] == "string"


def test_container_state_wire_values():
    assert {s.name: s.value for s in ContainerState} == {
        "RESTARTING": "restarting",
        "RUNNING": "running",
        "EXITED": "exited",
        "DEAD": "dead",
    }


@pytest.mark.parametrize(
    "relative",
    ["deployments/statuses.py", "models/statuses.py", "benchmarks/statuses.py"],
)
def test_status_modules_are_dependency_leaves(relative):
    tree = ast.parse((APP_DIR / relative).read_text(encoding="utf-8"))
    imported = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            imported.append(node.module or "")
        elif isinstance(node, ast.Import):
            imported.extend(alias.name for alias in node.names)
    assert [name for name in imported if name.split(".")[0] == "app"] == []
