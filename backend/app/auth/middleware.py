from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.auth import service

EXEMPT_PATHS = {
    "/api/health",
    "/api/auth/status",
    "/api/auth/setup",
    "/api/auth/login",
}


def _has_valid_session(request: Request) -> bool:
    token = request.cookies.get(service.SESSION_COOKIE)
    if token is None:
        return False
    with request.app.state.session_factory() as db:
        return service.validate_session(db, token)


def install_auth_middleware(app: FastAPI) -> None:
    @app.middleware("http")
    async def require_session(request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/") and path not in EXEMPT_PATHS:
            if not await run_in_threadpool(_has_valid_session, request):
                return JSONResponse(
                    status_code=401, content={"detail": "auth.unauthorized"}
                )
        return await call_next(request)
