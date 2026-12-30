import asyncio
import time
from contextlib import asynccontextmanager, suppress
from importlib.metadata import version

from fastapi import Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth import purge as session_purge
from app.auth.middleware import install_auth_middleware
from app.auth.router import router as auth_router
from app.auth.throttle import LoginThrottle
from app.benchmarks import service as benchmarks_service
from app.benchmarks.router import router as benchmarks_router
from app.benchmarks.runner import DockerRunner
from app.config import get_settings
from app.db.session import get_db, make_engine, make_session_factory
from app.deployments import reconcile, supervisor, watcher
from app.deployments.router import engine_images_router
from app.deployments.router import router as deployments_router
from app.hardware import poller as hardware_poller
from app.hardware.router import router as hardware_router
from app.metrics import collector as metrics_collector
from app.metrics.router import router as metrics_router
from app.models import service as models_service
from app.models.router import router as models_router
from app.parameters.router import router as parameters_router
from app.playground.router import router as playground_router
from app.recipes.router import router as recipes_router
from app.recipes.store import load_snapshot
from app.static import SPAStaticFiles


def create_app() -> FastAPI:
    settings = get_settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        watch_task: asyncio.Task | None = None
        poll_task: asyncio.Task | None = None
        metrics_task: asyncio.Task | None = None
        purge_task = asyncio.create_task(session_purge.purge_loop(app.state.session_factory))
        if settings.hardware_stream_enabled:
            poll_task = asyncio.create_task(hardware_poller.poll_loop(settings))
        if settings.metrics_enabled:
            metrics_task = asyncio.create_task(
                metrics_collector.collect_loop(app.state.session_factory, settings)
            )
        models_service.resume_interrupted(app.state.session_factory, settings)
        await benchmarks_service.recover(
            app.state.session_factory,
            app.state.benchmark_runner if settings.lifecycle_enabled else None,
        )
        if settings.lifecycle_enabled:
            since = time.time()
            reconciled = await reconcile.reconcile(app.state.session_factory, settings)
            watch_task = asyncio.create_task(
                watcher.watch(
                    app.state.session_factory, settings, since=since, reconciled=reconciled
                )
            )
        yield
        for task in (watch_task, poll_task, metrics_task, purge_task):
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        await benchmarks_service.shutdown()
        await supervisor.shutdown()

    app = FastAPI(title="vLLM WebUI", version=version("vllm-webui-backend"), lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=400, content={"detail": jsonable_encoder(exc.errors())}
        )

    engine = make_engine(settings.database_url)
    app.state.engine = engine
    app.state.session_factory = make_session_factory(engine)

    app.state.login_throttle = LoginThrottle()
    app.state.recipe_snapshot = load_snapshot(settings.recipes_file)
    app.state.benchmark_runner = DockerRunner(settings)

    install_auth_middleware(app)
    app.include_router(auth_router)
    app.include_router(hardware_router)
    app.include_router(recipes_router)
    app.include_router(models_router)
    app.include_router(deployments_router)
    app.include_router(engine_images_router)
    app.include_router(playground_router)
    app.include_router(metrics_router)
    app.include_router(parameters_router)
    app.include_router(benchmarks_router)

    @app.get("/api/health")
    def health(db: Session = Depends(get_db)) -> JSONResponse:
        try:
            db.execute(text("SELECT 1"))
        except Exception:
            return JSONResponse(status_code=503, content={"status": "unhealthy"})
        return JSONResponse(content={"status": "ok"})

    if settings.static_dir.is_dir():
        app.mount("/", SPAStaticFiles(directory=settings.static_dir, html=True), name="static")

    return app


app = create_app()
