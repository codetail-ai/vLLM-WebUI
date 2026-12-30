import pytest
from conftest import ADMIN_PASSWORD, ADMIN_USERNAME, login
from fastapi.testclient import TestClient

from app.auth import throttle


def _attempt(client, password, username=ADMIN_USERNAME):
    return client.post("/api/auth/login", json={"username": username, "password": password})


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(throttle.time, "monotonic", lambda: now[0])
    return now


def test_repeated_failures_block_even_the_right_password(client, clock):
    login(client)
    for _ in range(throttle.MAX_FAILURES):
        assert _attempt(client, "wrong").status_code == 401
    resp = _attempt(client, ADMIN_PASSWORD)
    assert resp.status_code == 429
    assert resp.json()["detail"] == "auth.too_many_attempts"
    assert int(resp.headers["retry-after"]) == throttle.WINDOW_SECONDS


def test_unknown_usernames_count_as_failures(client, clock):
    login(client)
    for _ in range(throttle.MAX_FAILURES):
        assert _attempt(client, "wrong", username="nobody").status_code == 401
    assert _attempt(client, "wrong", username="nobody").status_code == 429


def test_login_works_again_after_the_window(client, clock):
    login(client)
    for _ in range(throttle.MAX_FAILURES):
        _attempt(client, "wrong")
    clock[0] += throttle.WINDOW_SECONDS
    assert _attempt(client, ADMIN_PASSWORD).status_code == 200


def test_success_clears_earlier_failures(client, clock):
    login(client)
    for _ in range(2):
        for _ in range(throttle.MAX_FAILURES - 1):
            assert _attempt(client, "wrong").status_code == 401
        assert _attempt(client, ADMIN_PASSWORD).status_code == 200


def test_one_address_does_not_block_another(make_app, clock):
    app = make_app()
    with TestClient(app, client=("10.0.0.1", 1)) as first:
        login(first)
        for _ in range(throttle.MAX_FAILURES + 1):
            _attempt(first, "wrong")
        assert _attempt(first, ADMIN_PASSWORD).status_code == 429
        second = TestClient(app, client=("10.0.0.2", 1))
        assert _attempt(second, ADMIN_PASSWORD).status_code == 200


def test_expired_addresses_are_forgotten(clock):
    limiter = throttle.LoginThrottle()
    limiter.attempt("10.0.0.1")
    clock[0] += throttle.WINDOW_SECONDS
    limiter.attempt("10.0.0.2")
    assert set(limiter._attempts) == {"10.0.0.2"}
