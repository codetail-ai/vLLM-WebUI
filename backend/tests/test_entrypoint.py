import os
import subprocess
from pathlib import Path

import pytest

ENTRYPOINT = Path(__file__).resolve().parents[2] / "docker" / "entrypoint.sh"

_STUB_UV = """#!/bin/sh
case "$*" in
  *"alembic current"*) cat current.txt; exit "$(cat current_exit.txt)" ;;
  *"alembic upgrade head"*) printf half-migrated > data/app.db; exit "$(cat upgrade_exit.txt)" ;;
esac
echo "uv ran $*"
"""


@pytest.fixture
def boot(tmp_path):
    (tmp_path / "bin").mkdir()
    (tmp_path / ".venv" / "bin").mkdir(parents=True)
    (tmp_path / "data").mkdir()
    for path, content in {
        "bin/uv": _STUB_UV,
        ".venv/bin/uvicorn": '#!/bin/sh\necho "uvicorn pid=$$ $*"\n',
    }.items():
        (tmp_path / path).write_text(content)
        (tmp_path / path).chmod(0o755)

    def _boot(current: str, *, current_exit: int = 0, upgrade_exit: int = 0):
        (tmp_path / "current.txt").write_text(current)
        (tmp_path / "current_exit.txt").write_text(str(current_exit))
        (tmp_path / "upgrade_exit.txt").write_text(str(upgrade_exit))
        env = {
            **os.environ, "DATA_DIR": str(tmp_path / "data"),
            "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}",
        }
        with subprocess.Popen(
            ["sh", str(ENTRYPOINT)], cwd=tmp_path, env=env, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        ) as proc:
            output = proc.communicate(timeout=10)[0]
        return proc, output

    return _boot


def _backups(tmp_path) -> dict[str, str]:
    return {p.name: p.read_text() for p in (tmp_path / "data").iterdir() if p.name != "app.db"}


def test_backup_survives_restarts_after_a_failed_migration(boot, tmp_path):
    (tmp_path / "data" / "app.db").write_text("good")
    for _ in range(2):
        proc, output = boot("abc123\n", upgrade_exit=1)
        assert proc.returncode == 1
        assert "uvicorn" not in output
    assert (tmp_path / "data" / "app.db").read_text() == "half-migrated"
    assert _backups(tmp_path) == {"app.db.abc123.bak": "good"}


def test_no_backup_when_already_at_head(boot, tmp_path):
    (tmp_path / "data" / "app.db").write_text("good")
    proc, _ = boot("abc123 (head)\n")
    assert proc.returncode == 0
    assert _backups(tmp_path) == {}


@pytest.mark.parametrize("current_exit", [0, 1])
def test_unreadable_revision_is_backed_up_once(boot, tmp_path, current_exit):
    (tmp_path / "data" / "app.db").write_text("good")
    for _ in range(2):
        boot("", current_exit=current_exit, upgrade_exit=1)
    assert _backups(tmp_path) == {"app.db.unknown.bak": "good"}


def test_first_boot_without_database_makes_no_backup(boot, tmp_path):
    proc, _ = boot("")
    assert proc.returncode == 0
    assert _backups(tmp_path) == {}


def test_uvicorn_replaces_the_shell_and_bounds_graceful_shutdown(boot):
    proc, output = boot("")
    assert f"uvicorn pid={proc.pid} app.main:app" in output
    assert "--timeout-graceful-shutdown 5" in output
