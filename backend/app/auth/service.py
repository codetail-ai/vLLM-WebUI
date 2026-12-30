import hashlib
import re
import secrets
import time

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.db.models import AuthSession, Setting

PASSWORD_HASH_KEY = "admin_password_hash"
USERNAME_KEY = "admin_username"
USERNAME_PATTERN = re.compile(r"[a-z0-9]{4,32}")
SESSION_COOKIE = "vllm_webui_session"
MIN_PASSWORD_LENGTH = 8

_hasher = PasswordHasher()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def is_initialized(db: Session) -> bool:
    return db.get(Setting, PASSWORD_HASH_KEY) is not None


def _upsert(db: Session, key: str, value: str) -> None:
    row = db.get(Setting, key)
    if row is None:
        db.add(Setting(key=key, value=value))
    else:
        row.value = value


def get_username(db: Session) -> str | None:
    row = db.get(Setting, USERNAME_KEY)
    return row.value if row else None


def is_valid_username(name: str) -> bool:
    return USERNAME_PATTERN.fullmatch(name) is not None


def set_password(db: Session, password: str) -> None:
    _upsert(db, PASSWORD_HASH_KEY, _hasher.hash(password))
    db.commit()


def set_credentials(db: Session, username: str, password: str) -> None:
    _upsert(db, USERNAME_KEY, username)
    _upsert(db, PASSWORD_HASH_KEY, _hasher.hash(password))
    db.commit()


def verify_password(db: Session, password: str) -> bool:
    row = db.get(Setting, PASSWORD_HASH_KEY)
    if row is None:
        return False
    try:
        _hasher.verify(row.value, password)
    except VerifyMismatchError:
        return False
    return True


def create_session(db: Session, ttl_seconds: int) -> str:
    token = secrets.token_urlsafe(32)
    expires_at = int(time.time()) + ttl_seconds
    db.add(AuthSession(token_hash=_hash_token(token), expires_at=expires_at))
    db.commit()
    return token


def validate_session(db: Session, token: str) -> bool:
    row = db.get(AuthSession, _hash_token(token))
    if row is None:
        return False
    if row.expires_at < int(time.time()):
        db.delete(row)
        db.commit()
        return False
    return True


def delete_session(db: Session, token: str) -> None:
    row = db.get(AuthSession, _hash_token(token))
    if row is not None:
        db.delete(row)
        db.commit()


def delete_all_sessions(db: Session) -> None:
    db.execute(delete(AuthSession))
    db.commit()


def purge_expired_sessions(db: Session) -> int:
    result = db.execute(delete(AuthSession).where(AuthSession.expires_at < int(time.time())))
    db.commit()
    return result.rowcount
