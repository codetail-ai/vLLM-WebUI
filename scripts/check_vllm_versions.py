import argparse
import fcntl
import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import time
import traceback
from contextlib import suppress
from pathlib import Path

import docker
import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND = REPO_ROOT / "backend"
sys.path.insert(0, str(BACKEND))

from app.config import Settings  # noqa: E402
from app.deployments import docker_ops, errors  # noqa: E402
from app.deployments.service import resolve_image_tag  # noqa: E402
from app.recipes.models import RecipeSnapshot  # noqa: E402

LABEL = "vllm-webui-version-check"
LOCK_FILE = Path(tempfile.gettempdir()) / f"{LABEL}.lock"
PARAMS = {"gpu_memory_utilization": 0.7, "max_model_len": 4096}
KV_SHORT_MAX_MODEL_LEN = 32768
KV_SHORT_EXTRA_ARGS = "--kv-cache-memory-bytes 83886080"
START_TIMEOUT_SECONDS = 1200
METRICS_TIMEOUT_SECONDS = 60
CHAT_MAX_TOKENS = 64
FAKE_ARCHITECTURE = "NoSuchModelForCausalLM"


def log(*parts: object) -> None:
    print(time.strftime("%H:%M:%S"), *parts, flush=True)


def catalog_tags() -> list[str]:
    settings = Settings.model_construct()
    snapshot = RecipeSnapshot.model_validate_json(
        (BACKEND / settings.recipes_file).read_text("utf-8")
    )
    tags = {
        resolve_image_tag(settings, variant).rpartition(":")[2]
        for recipe in snapshot.recipes for variant in recipe.variants
    }
    return sorted(tags, key=lambda tag: [int(p) for p in tag.removeprefix("v").split(".")])


def poll(read, what: str, timeout: float):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = read()
        if value:
            return value
        time.sleep(1)
    raise TimeoutError(what)


def default_env() -> dict[str, str]:
    defaults = {
        name.upper(): str(field.default) for name, field in Settings.model_fields.items()
    }
    return {**os.environ, **defaults}


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def expect(condition: object, detail: object) -> None:
    if not condition:
        raise AssertionError(detail)


class WebUI:
    def __init__(self, root: Path) -> None:
        env = {
            **default_env(), "DATA_DIR": str(root / "data"), "MODELS_DIR": str(root / "models"),
            "DOCKER_MANAGED_LABEL": LABEL, "DEPLOY_PORT_MIN": "18100", "DEPLOY_PORT_MAX": "18110",
            "METRICS_SCRAPE_SECONDS": "2",
        }
        with (root / "webui.log").open("w") as output:
            subprocess.run(
                [sys.executable, "-m", "alembic", "upgrade", "head"],
                cwd=BACKEND, env=env, check=True, stdout=output, stderr=subprocess.STDOUT,
            )
            port = free_port()
            self._process = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port)],
                cwd=BACKEND, env=env, stdout=output, stderr=subprocess.STDOUT,
            )
        self.http = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=120)

    def wait_ready(self) -> None:
        def ready() -> bool:
            expect(self._process.poll() is None, "WebUI exited, see webui.log")
            with suppress(httpx.HTTPError):
                return self.http.get("/api/auth/status").status_code == 200
            return False

        poll(ready, "WebUI start", 60)
        self.call("POST", "/api/auth/setup",
                  json={"username": "check", "password": secrets.token_urlsafe(16)})

    def call(self, method: str, path: str, **kwargs):
        response = self.http.request(method, path, **kwargs)
        expect(response.is_success, f"{method} {path}: {response.status_code} {response.text}")
        return response.json() if response.content else None

    def close(self) -> None:
        self.http.close()
        self._process.terminate()
        try:
            self._process.wait(60)
        except subprocess.TimeoutExpired:
            self._process.kill()
            self._process.wait()


class VersionCheck:
    def __init__(
        self, ui: WebUI, client: docker.DockerClient, tag: str, env: dict[str, str]
    ) -> None:
        self._ui, self._client, self._tag, self._env = ui, client, tag, env
        self._id = ""
        self.results: dict[str, dict] = {}

    def run(self, recipe_id: str, broken_recipe_id: str) -> dict[str, dict]:
        steps = [
            ("deploy", lambda: self._deploy(recipe_id)),
            ("chat_stream", self._chat),
            ("metrics", self._metrics),
            ("restart", self._restart),
            ("unknown_argument", self._unknown_argument),
            ("kv_cache_insufficient", self._kv_cache),
            ("delete", self._delete),
            ("architecture_unsupported", lambda: self._architecture(broken_recipe_id)),
        ]
        for name, step in steps:
            started = time.monotonic()
            try:
                outcome = {"ok": True, "detail": step()}
            except Exception as exc:  # noqa: BLE001
                outcome = {"ok": False, "detail": f"{type(exc).__name__}: {exc}"}
                if not isinstance(exc, (AssertionError, TimeoutError)):
                    traceback.print_exc()
            outcome["seconds"] = round(time.monotonic() - started, 1)
            self.results[name] = outcome
            log(self._tag, name, "PASS" if outcome["ok"] else "FAIL", outcome["detail"])
            if name == "deploy" and not outcome["ok"]:
                break
        return self.results

    def _settle(self, *, allow: str) -> dict:
        def settled() -> dict | None:
            row = self._ui.call("GET", f"/api/deployments/{self._id}")
            return row if row["status"] in {"running", "failed", "stopped"} else None

        row = poll(settled, f"{self._tag} did not settle", START_TIMEOUT_SECONDS)
        expect(row["status"] == allow, {
            "status": row["status"], "error": row["error_key"], "params": row["error_params"],
            "log": row["failure_log"],
        })
        return row

    def _create(self, recipe_id: str) -> None:
        recipe = self._ui.call("GET", f"/api/recipes/{recipe_id}")
        self._id = self._ui.call("POST", "/api/deployments", json={
            "recipe_id": recipe_id, "variant_name": recipe["variants"][0]["name"],
            "params": PARAMS, "image_tag": self._tag, "env": self._env,
        })["id"]

    def _deploy(self, recipe_id: str) -> dict:
        self._create(recipe_id)
        row = self._settle(allow="running")
        expect(row["smoke_result"]["ok"], row["smoke_result"])
        containers = self._containers()
        expect(len(containers) == 1, f"{len(containers)} containers")
        image = containers[0].attrs["Config"]["Image"]
        expect(image.endswith(f":{self._tag}"), image)
        return {"smoke_latency_ms": row["smoke_result"]["latency_ms"]}

    def _chat(self) -> dict:
        text, finish, usage, done = "", None, None, False
        with self._ui.http.stream("POST", "/api/playground/chat", json={
            "deployment_id": self._id, "max_tokens": CHAT_MAX_TOKENS,
            "messages": [{"role": "user", "content": "Count from 1 to 20."}],
        }) as response:
            expect(response.status_code == 200, response.status_code)
            chunks = 0
            for line in response.iter_lines():
                if not line.startswith("data: "):
                    continue
                if line == "data: [DONE]":
                    done = True
                    continue
                event = json.loads(line.removeprefix("data: "))
                expect("error" not in event, event)
                usage = event.get("usage") or usage
                for choice in event["choices"]:
                    delta = choice["delta"]
                    piece = delta.get("content") or delta.get("reasoning") or ""
                    chunks += bool(piece)
                    text += piece
                    finish = choice.get("finish_reason") or finish
        expect(done and text and chunks > 1, {"done": done, "text": text, "chunks": chunks})
        expect(finish in {"stop", "length"}, finish)
        expect(usage and usage["completion_tokens"] > 0, usage)
        return {"finish_reason": finish, "completion_tokens": usage["completion_tokens"]}

    def _metrics(self) -> dict:
        positive = ("output_tps", "input_tps", "rps", "ttft_p95_ms")
        present = ("waiting", "running", "kv_cache_pct")
        last: dict = {}

        def complete() -> dict | None:
            self._ui.call("POST", "/api/playground/chat", json={
                "deployment_id": self._id, "max_tokens": CHAT_MAX_TOKENS, "stream": False,
                "messages": [{"role": "user", "content": "Count from 1 to 20."}],
            })
            service = self._ui.call("GET", "/api/metrics/services")["services"][0]
            last.update({f: service[f] for f in (*positive, *present)})
            ok = all(last[f] for f in positive) and all(last[f] is not None for f in present)
            return last if ok else None

        try:
            return poll(complete, "metrics", METRICS_TIMEOUT_SECONDS)
        except TimeoutError:
            raise AssertionError(last) from None

    def _restart(self) -> None:
        self._ui.call("POST", f"/api/deployments/{self._id}/stop")
        self._settle(allow="stopped")
        self._ui.call("POST", f"/api/deployments/{self._id}/start")
        self._settle(allow="running")
        self._chat()

    def _fail_with(self, error_key: str, extra_args: str, **params: int) -> dict:
        self._ui.call("PUT", f"/api/deployments/{self._id}/config", json={
            "params": {**PARAMS, **params}, "extra_args": extra_args, "image_tag": self._tag,
            "env": self._env,
        })
        row = self._settle(allow="failed")
        expect(row["error_key"] == error_key, {
            "error": row["error_key"], "log": row["failure_log"],
        })
        return row["error_params"]

    def _unknown_argument(self) -> dict:
        params = self._fail_with(errors.UNKNOWN_ARGUMENT, "--no-such-flag")
        expect("--no-such-flag" in params["args"], params)
        return params

    def _kv_cache(self) -> dict:
        params = self._fail_with(
            errors.KV_CACHE_INSUFFICIENT, KV_SHORT_EXTRA_ARGS,
            max_model_len=KV_SHORT_MAX_MODEL_LEN,
        )
        expect(params.get("max_model_len") == KV_SHORT_MAX_MODEL_LEN, params)
        expect(params.get("suggested_max_model_len"), params)
        return params

    def _architecture(self, recipe_id: str) -> dict:
        self._create(recipe_id)
        row = self._settle(allow="failed")
        expect(row["error_key"] == errors.ARCHITECTURE_UNSUPPORTED, {
            "error": row["error_key"], "log": row["failure_log"],
        })
        expect(row["error_params"]["architecture"] == FAKE_ARCHITECTURE, row["error_params"])
        self._delete()
        return row["error_params"]

    def _delete(self) -> None:
        self._ui.call("DELETE", f"/api/deployments/{self._id}")
        expect(self._containers() == [], "container left behind")

    def _containers(self) -> list:
        return self._client.containers.list(
            all=True, filters={"label": f"managed-by={LABEL}"}
        )


def break_architecture(model: Path, target: Path) -> Path:
    target.mkdir(parents=True)
    for source in model.iterdir():
        if source.is_file():
            (target / source.name).symlink_to(source)
    config = json.loads((model / "config.json").read_text("utf-8"))
    config["architectures"] = [FAKE_ARCHITECTURE]
    (target / "config.json").unlink()
    (target / "config.json").write_text(json.dumps(config), "utf-8")
    return target


def ensure_image(client: docker.DockerClient, tag: str) -> None:
    image = f"{Settings.model_construct().vllm_image_repo}:{tag}"
    if not docker_ops.image_exists(client, image):
        docker_ops.pull_image(client, image)


def remove_containers(client: docker.DockerClient) -> None:
    for container in client.containers.list(
        all=True, filters={"label": f"managed-by={LABEL}"}
    ):
        container.remove(force=True, v=True)


def check(
    client: docker.DockerClient, tag: str, model: Path, env: dict[str, str]
) -> dict[str, dict]:
    with tempfile.TemporaryDirectory(prefix="vllm-version-check-") as tmp:
        root = Path(tmp)
        (root / "data").mkdir()
        (root / "models").mkdir()
        broken = break_architecture(model, root / "broken-arch")
        ui = None
        try:
            ui = WebUI(root)
            ui.wait_ready()
            recipes = [
                ui.call("POST", "/api/recipes/custom", json={
                    "source": "local", "local_path": str(path), "name": name,
                })["id"]
                for path, name in ((model, "version-check"), (broken, "version-check-broken"))
            ]
            return VersionCheck(ui, client, tag, env).run(*recipes)
        except BaseException:
            print((root / "webui.log").read_text()[-3000:], file=sys.stderr)
            raise
        finally:
            try:
                if ui is not None:
                    ui.close()
            finally:
                remove_containers(client)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("tags", nargs="*", help="vLLM image tags; default: all catalog tags")
    parser.add_argument("--model", type=Path, help="local model with a context of 32768 or more")
    parser.add_argument(
        "--env", action="append", default=[], metavar="KEY=VALUE",
        type=lambda pair: tuple(pair.split("=", 1)), help="container environment variable",
    )
    parser.add_argument("--output", type=Path, help="write a JSON report to this file")
    parser.add_argument("--list", action="store_true", help="print the catalog tags and exit")
    args = parser.parse_args()
    tags = args.tags or catalog_tags()
    if args.list:
        print("\n".join(tags))
        return 0
    if args.model is None:
        parser.error("--model is required")
    lock = LOCK_FILE.open("w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        parser.error("another check is already running")
    client = docker.from_env()
    report = {}
    for tag in tags:
        try:
            ensure_image(client, tag)
        except docker.errors.APIError as exc:
            log(tag, "pull FAIL", exc)
            report[tag] = {"pull": {"ok": False, "detail": str(exc)}}
        else:
            report[tag] = check(client, tag, args.model.resolve(), dict(args.env))
        if args.output:
            args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False), "utf-8")
    failed = [
        f"{tag} {name}" for tag, steps in report.items()
        for name, outcome in steps.items() if not outcome["ok"]
    ]
    log("FAILED: " + ", ".join(failed) if failed else "ALL PASSED")
    return 1 if failed else 0


if __name__ == "__main__":
    for received in (signal.SIGTERM, signal.SIGHUP):
        if signal.getsignal(received) is not signal.SIG_IGN:
            signal.signal(received, lambda number, _: sys.exit(128 + number))
    sys.exit(main())
