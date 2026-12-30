from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import i18n_keys
from app.auth import service, throttle
from app.config import Settings, get_settings
from app.db.session import get_db
from app.parameters.service import session_ttl_seconds

router = APIRouter(prefix="/api/auth")


class SetupBody(BaseModel):
    username: str
    password: str


class LoginBody(BaseModel):
    username: str
    password: str


class ChangePasswordBody(BaseModel):
    current_password: str
    new_password: str


def _start_session(response: Response, db: Session, settings: Settings) -> None:
    ttl = session_ttl_seconds(db, settings)
    response.set_cookie(
        service.SESSION_COOKIE,
        service.create_session(db, ttl),
        max_age=ttl,
        httponly=True,
        samesite="lax",
    )


@router.get("/status")
def status(
    request: Request, db: Session = Depends(get_db)
) -> dict[str, bool | str | None]:
    token = request.cookies.get(service.SESSION_COOKIE)
    authenticated = token is not None and service.validate_session(db, token)
    return {
        "initialized": service.is_initialized(db),
        "authenticated": authenticated,
        "username": service.get_username(db) if authenticated else None,
    }


@router.post("/setup")
def setup(
    body: SetupBody,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if service.is_initialized(db):
        raise HTTPException(status_code=409, detail=i18n_keys.AUTH_ALREADY_INITIALIZED)
    username = body.username.strip()
    if not service.is_valid_username(username):
        raise HTTPException(status_code=400, detail=i18n_keys.AUTH_USERNAME_INVALID)
    if len(body.password) < service.MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=i18n_keys.AUTH_PASSWORD_TOO_SHORT)
    service.set_credentials(db, username, body.password)
    _start_session(response, db, settings)
    return {"status": "ok"}


@router.post("/login")
def login(
    body: LoginBody,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if not service.is_initialized(db):
        raise HTTPException(status_code=409, detail=i18n_keys.AUTH_NOT_INITIALIZED)
    limiter = request.app.state.login_throttle
    address = request.client.host if request.client else ""
    try:
        limiter.attempt(address)
    except throttle.TooManyAttemptsError as exc:
        raise HTTPException(
            status_code=429, detail=i18n_keys.AUTH_TOO_MANY_ATTEMPTS,
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
    if body.username != service.get_username(db):
        raise HTTPException(status_code=401, detail=i18n_keys.AUTH_INVALID_CREDENTIALS)
    if not service.verify_password(db, body.password):
        raise HTTPException(status_code=401, detail=i18n_keys.AUTH_INVALID_CREDENTIALS)
    limiter.succeed(address)
    _start_session(response, db, settings)
    return {"status": "ok"}


@router.post("/logout")
def logout(
    request: Request, response: Response, db: Session = Depends(get_db)
) -> dict[str, str]:
    token = request.cookies.get(service.SESSION_COOKIE)
    if token:
        service.delete_session(db, token)
    response.delete_cookie(service.SESSION_COOKIE)
    return {"status": "ok"}


@router.post("/logout-all")
def logout_all(response: Response, db: Session = Depends(get_db)) -> dict[str, str]:
    service.delete_all_sessions(db)
    response.delete_cookie(service.SESSION_COOKIE)
    return {"status": "ok"}


@router.post("/change-password")
def change_password(
    body: ChangePasswordBody,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if not service.verify_password(db, body.current_password):
        raise HTTPException(status_code=401, detail=i18n_keys.AUTH_INVALID_PASSWORD)
    if len(body.new_password) < service.MIN_PASSWORD_LENGTH:
        raise HTTPException(status_code=400, detail=i18n_keys.AUTH_PASSWORD_TOO_SHORT)
    service.set_password(db, body.new_password)
    service.delete_all_sessions(db)
    _start_session(response, db, settings)
    return {"status": "ok"}
