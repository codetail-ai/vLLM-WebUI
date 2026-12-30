import json
import shutil
from pathlib import Path

import pytest

from recipe_sync.cli import main

FIXTURES = Path(__file__).parent / "fixtures"
REPO = FIXTURES / "repo"


def not_found(url, headers):
    return 404, b""


def run_main(tmp_path, *extra, http_get=not_found, deny_file=FIXTURES / "exclude-test.yaml"):
    ms_meta = tmp_path / "ms-meta.yaml"
    if not ms_meta.exists():
        shutil.copy(FIXTURES / "ms-meta.yaml", ms_meta)
    argv = [
        "--source-dir", str(REPO),
        "--output", str(tmp_path / "out.json"),
        "--deny-file", str(deny_file),
        "--ms-meta", str(ms_meta),
        "--exclusions", str(tmp_path / "exclusions.yaml"),
        *extra,
    ]
    return main(argv, http_get=http_get, today="2026-11-15")


def _write_gone_snapshot(path):
    snap = {"recipes": [{"id": "testorg/gone", "variants": [{"name": "default"}]}]}
    path.write_text(json.dumps(snap), encoding="utf-8")


def test_main_exit_zero_on_fixture(tmp_path, capsys):
    assert run_main(tmp_path) == 0
    assert "wrote 9 recipes / 16 variants" in capsys.readouterr().out


def test_main_exit_one_when_blocked(tmp_path, capsys):
    _write_gone_snapshot(tmp_path / "out.json")
    assert run_main(tmp_path) == 1
    out = capsys.readouterr().out
    assert "removals blocked" in out
    assert "testorg/gone#default" in out


def test_main_allow_removals(tmp_path):
    _write_gone_snapshot(tmp_path / "out.json")
    assert run_main(tmp_path, "--allow-removals") == 0


def test_main_exit_one_on_stale_exclude(tmp_path, capsys):
    stale = tmp_path / "exclude.yaml"
    stale.write_text(
        "exclude:\n  - path: models/gone-org/RemovedModel.yaml\n    reason: OCR\n",
        encoding="utf-8",
    )
    assert run_main(tmp_path, deny_file=stale) == 1
    assert "models/gone-org/RemovedModel.yaml" in capsys.readouterr().err


def test_main_probe_errors_do_not_fail(tmp_path):
    def broken(url, headers):
        raise OSError("network down")

    assert run_main(tmp_path, http_get=broken) == 0


OLD_SHA = "a" * 40
NEW_SHA = "b" * 40


class Env:
    def __init__(self, tmp_path, github=None):
        self.tmp = tmp_path
        self.config = tmp_path / "config.yaml"
        self.config.write_text(
            f"# Upstream source\nrepo: vllm-project/recipes\ncommit: {OLD_SHA}\n", encoding="utf-8"
        )
        self.out = tmp_path / "out.json"
        self.exclusions = tmp_path / "exclusions.yaml"
        self.ms_meta = tmp_path / "ms-meta.yaml"
        self.github = github or (200, NEW_SHA.encode())
        self.downloads: list[str] = []
        self.urls: list[str] = []

    def http_get(self, url, headers):
        self.urls.append(url)
        if "api.github.com" in url:
            return self.github
        return 404, b""

    def download(self, repo, commit, dest):
        self.downloads.append(commit)
        shutil.copytree(REPO, dest / "recipes-x")
        return dest / "recipes-x"

    def run(self, *extra):
        argv = [
            "--config", str(self.config),
            "--output", str(self.out),
            "--deny-file", str(FIXTURES / "exclude-test.yaml"),
            "--ms-meta", str(self.ms_meta),
            "--exclusions", str(self.exclusions),
            *extra,
        ]
        return main(argv, http_get=self.http_get, download=self.download, today="2026-11-15")


@pytest.fixture
def env(tmp_path):
    e = Env(tmp_path)
    shutil.copy(FIXTURES / "ms-meta.yaml", e.ms_meta)
    return e


def test_refresh_rejects_source_dir(env):
    with pytest.raises(SystemExit) as exc:
        env.run("--refresh", "--source-dir", str(REPO))
    assert exc.value.code == 2


def test_refresh_bumps_config_after_write(env, capsys):
    original = env.config.read_text(encoding="utf-8")
    assert env.run("--refresh") == 0
    assert env.downloads == [NEW_SHA]
    assert env.config.read_text(encoding="utf-8") == original.replace(OLD_SHA, NEW_SHA)
    assert json.loads(env.out.read_text(encoding="utf-8"))["source"]["commit"] == NEW_SHA
    assert f"-> {NEW_SHA[:7]}" in capsys.readouterr().out


def test_refresh_same_commit_keeps_config(env, capsys):
    env.github = (200, OLD_SHA.encode())
    before = env.config.read_bytes()
    assert env.run("--refresh") == 0
    assert env.config.read_bytes() == before
    assert "(already latest)" in capsys.readouterr().out


def test_refresh_blocked_keeps_config(env, capsys):
    _write_gone_snapshot(env.out)
    config_before, out_before = env.config.read_bytes(), env.out.read_bytes()
    assert env.run("--refresh") == 1
    assert env.config.read_bytes() == config_before
    assert env.out.read_bytes() == out_before
    assert "config.yaml not updated" in capsys.readouterr().out


def test_refresh_github_failure_writes_nothing(tmp_path):
    env = Env(tmp_path, github=(500, b""))
    assert env.run("--refresh") == 1
    assert env.downloads == []
    assert not env.out.exists()
    assert not env.exclusions.exists()
    assert not env.ms_meta.exists()


def test_refresh_reprobes_cached_rows(env):
    assert env.run("--refresh") == 0
    assert any(
        "modelscope.cn" in u and u.endswith("/models/Qwen/Qwen3.5-4B") for u in env.urls
    )


def test_config_two_commit_lines_fails(tmp_path):
    env = Env(tmp_path)
    env.config.write_text(f"repo: x/y\ncommit: {OLD_SHA}\ncommit: {NEW_SHA}\n", encoding="utf-8")
    assert env.run() == 1
    assert not env.out.exists()
    assert not env.exclusions.exists()
    assert not env.ms_meta.exists()
