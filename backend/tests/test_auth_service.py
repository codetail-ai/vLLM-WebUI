import time

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.auth import service
from app.db import models
from app.db.base import Base

TTL = 3600


@pytest.fixture
def db(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        yield session


def test_not_initialized_before_setup(db):
    assert service.is_initialized(db) is False


def test_set_password_initializes_and_stores_argon2_hash(db):
    service.set_password(db, "hunter2secret")
    assert service.is_initialized(db) is True
    row = db.get(models.Setting, service.PASSWORD_HASH_KEY)
    assert row.value.startswith("$argon2")
    assert "hunter2secret" not in row.value


def test_verify_password(db):
    service.set_password(db, "hunter2secret")
    assert service.verify_password(db, "hunter2secret") is True
    assert service.verify_password(db, "wrong-password") is False


def test_verify_password_false_when_uninitialized(db):
    assert service.verify_password(db, "anything") is False


def test_set_password_overwrites_existing(db):
    service.set_password(db, "old-password-1")
    service.set_password(db, "new-password-2")
    assert service.verify_password(db, "old-password-1") is False
    assert service.verify_password(db, "new-password-2") is True


def test_get_username_none_when_unset(db):
    assert service.get_username(db) is None


def test_set_credentials_stores_username_and_argon2_hash(db):
    service.set_credentials(db, "operator1", "hunter2secret")
    assert service.get_username(db) == "operator1"
    assert service.is_initialized(db) is True
    row = db.get(models.Setting, service.PASSWORD_HASH_KEY)
    assert row.value.startswith("$argon2")
    assert "hunter2secret" not in row.value
    assert service.verify_password(db, "hunter2secret") is True


def test_set_credentials_overwrites_both_keys(db):
    service.set_credentials(db, "operator1", "old-password-1")
    service.set_credentials(db, "operator2", "new-password-2")
    assert service.get_username(db) == "operator2"
    assert service.verify_password(db, "old-password-1") is False
    assert service.verify_password(db, "new-password-2") is True


@pytest.mark.parametrize(
    "name",
    [
        "abcd",
        "admin1",
        "0000",
        "a" * 32,
    ],
)
def test_is_valid_username_accepts(name):
    assert service.is_valid_username(name) is True


@pytest.mark.parametrize(
    "name",
    [
        "abc",
        "a" * 33,
        "Admin1",
        "ADMIN",
        "admin_1",
        "admin-1",
        "admin.1",
        "admin@example.com",
        "ad min",
        " admin1",
        "admin1\n",
        "ádmin",
        "admin\uff11",
        "",
    ],
)
def test_is_valid_username_rejects(name):
    assert service.is_valid_username(name) is False


def test_create_and_validate_session(db):
    token = service.create_session(db, TTL)
    assert service.validate_session(db, token) is True
    assert service.validate_session(db, "forged-token") is False


def test_session_token_stored_hashed(db):
    token = service.create_session(db, TTL)
    rows = db.query(models.AuthSession).all()
    assert len(rows) == 1
    assert rows[0].token_hash != token


def test_expired_session_invalid(db, monkeypatch):
    token = service.create_session(db, TTL)
    real_now = time.time()
    monkeypatch.setattr(
        "app.auth.service.time.time",
        lambda: real_now + TTL + 1,
    )
    assert service.validate_session(db, token) is False


def test_delete_session(db):
    token = service.create_session(db, TTL)
    service.delete_session(db, token)
    assert service.validate_session(db, token) is False


def test_delete_all_sessions(db):
    t1 = service.create_session(db, TTL)
    t2 = service.create_session(db, TTL)
    service.delete_all_sessions(db)
    assert service.validate_session(db, t1) is False
    assert service.validate_session(db, t2) is False


def test_create_session_uses_given_ttl(db):
    service.create_session(db, 120)
    row = db.query(models.AuthSession).one()
    assert row.expires_at - int(time.time()) in (119, 120)


def test_purge_expired_sessions_removes_only_expired(db):
    service.create_session(db, TTL)
    db.add(models.AuthSession(token_hash="old", expires_at=int(time.time()) - 1))
    db.commit()
    assert service.purge_expired_sessions(db) == 1
    assert [r.token_hash for r in db.query(models.AuthSession).all()] != ["old"]
    assert db.query(models.AuthSession).count() == 1
