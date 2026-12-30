import pytest

PASSWORD = "correct-horse-8"
NEW_PASSWORD = "brand-new-pass-9"
USERNAME = "admin1"


def _setup(client, username=USERNAME, password=PASSWORD):
    return client.post(
        "/api/auth/setup", json={"username": username, "password": password}
    )


def _change(client, current=PASSWORD, new=NEW_PASSWORD):
    return client.post(
        "/api/auth/change-password",
        json={"current_password": current, "new_password": new},
    )


def test_status_before_setup(client):
    resp = client.get("/api/auth/status")
    assert resp.status_code == 200
    assert resp.json() == {
        "initialized": False,
        "authenticated": False,
        "username": None,
    }


def test_setup_sets_password_and_logs_in(client):
    resp = _setup(client)
    assert resp.status_code == 200
    assert "vllm_webui_session" in resp.cookies
    assert client.get("/api/auth/status").json() == {
        "initialized": True,
        "authenticated": True,
        "username": USERNAME,
    }


def test_setup_rejected_when_already_initialized(client):
    _setup(client)
    resp = client.post(
        "/api/auth/setup", json={"username": USERNAME, "password": "another-pass-9"}
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "auth.already_initialized"


def test_setup_rejects_short_password(client):
    resp = _setup(client, password="short")
    assert resp.status_code == 400
    assert resp.json()["detail"] == "auth.password_too_short"


@pytest.mark.parametrize(
    "username", ["abc", "Admin1", "admin@example.com", "ad min", ""]
)
def test_setup_rejects_invalid_username(client, username):
    resp = _setup(client, username=username)
    assert resp.status_code == 400
    assert resp.json()["detail"] == "auth.username_invalid"


def test_pydantic_validation_error_returns_400(client):
    resp = client.post("/api/auth/setup", json={"username": "admin1"})
    assert resp.status_code == 400
    assert isinstance(resp.json()["detail"], list)
    assert resp.json()["detail"][0]["loc"] == ["body", "password"]


def test_setup_validates_username_before_password(client):
    resp = _setup(client, username="abc", password="short")
    assert resp.json()["detail"] == "auth.username_invalid"


def test_setup_trims_surrounding_whitespace_from_username(client):
    resp = _setup(client, username="  operator1  ")
    assert resp.status_code == 200
    assert client.get("/api/auth/status").json()["username"] == "operator1"


def test_login_uses_stored_custom_username(client):
    _setup(client, username="operator1")
    client.cookies.clear()
    assert (
        client.post(
            "/api/auth/login",
            json={"username": "operator1", "password": PASSWORD},
        ).status_code
        == 200
    )
    client.cookies.clear()
    assert (
        client.post(
            "/api/auth/login",
            json={"username": "admin1", "password": PASSWORD},
        ).status_code
        == 401
    )


def test_status_hides_username_when_not_authenticated(client):
    _setup(client)
    client.cookies.clear()
    assert client.get("/api/auth/status").json() == {
        "initialized": True,
        "authenticated": False,
        "username": None,
    }


def test_login_before_setup_rejected(client):
    resp = client.post(
        "/api/auth/login", json={"username": USERNAME, "password": "whatever-123"}
    )
    assert resp.status_code == 409
    assert resp.json()["detail"] == "auth.not_initialized"


def test_login_wrong_password(client):
    _setup(client)
    client.cookies.clear()
    resp = client.post(
        "/api/auth/login", json={"username": USERNAME, "password": "wrong-password"}
    )
    assert resp.status_code == 401
    assert resp.json()["detail"] == "auth.invalid_credentials"
    assert client.get("/api/auth/status").json()["authenticated"] is False


def test_login_wrong_username(client):
    _setup(client)
    client.cookies.clear()
    resp = client.post(
        "/api/auth/login",
        json={"username": "root1", "password": PASSWORD},
    )
    assert resp.status_code == 401
    assert resp.json()["detail"] == "auth.invalid_credentials"


def test_login_success(client):
    _setup(client)
    client.cookies.clear()
    resp = client.post(
        "/api/auth/login", json={"username": USERNAME, "password": PASSWORD}
    )
    assert resp.status_code == 200
    assert client.get("/api/auth/status").json()["authenticated"] is True


def test_logout(client):
    _setup(client)
    resp = client.post("/api/auth/logout")
    assert resp.status_code == 200
    assert client.get("/api/auth/status").json()["authenticated"] is False


def test_change_password_requires_correct_current(client):
    _setup(client)
    resp = _change(client, current="wrong-password")
    assert resp.status_code == 401
    assert resp.json()["detail"] == "auth.invalid_password"


def test_change_password_rejects_short_new(client):
    _setup(client)
    resp = _change(client, new="short")
    assert resp.status_code == 400
    assert resp.json()["detail"] == "auth.password_too_short"


def test_change_password_invalidates_old_sessions(client):
    _setup(client)
    old_token = client.cookies["vllm_webui_session"]
    resp = _change(client)
    assert resp.status_code == 200
    assert client.get("/api/auth/status").json()["authenticated"] is True
    client.cookies.set("vllm_webui_session", old_token)
    assert client.get("/api/auth/status").json()["authenticated"] is False


def test_change_password_switches_valid_password(client):
    _setup(client)
    _change(client)
    client.cookies.clear()
    assert (
        client.post(
            "/api/auth/login", json={"username": USERNAME, "password": PASSWORD}
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login", json={"username": USERNAME, "password": NEW_PASSWORD}
        ).status_code
        == 200
    )


def test_logout_all_revokes_every_session_including_current(client):
    _setup(client)
    first = client.cookies["vllm_webui_session"]
    client.cookies.clear()
    client.post("/api/auth/login", json={"username": USERNAME, "password": PASSWORD})
    resp = client.post("/api/auth/logout-all")
    assert resp.status_code == 200
    assert "vllm_webui_session" not in resp.cookies or resp.cookies["vllm_webui_session"] == ""
    assert client.get("/api/auth/status").json()["authenticated"] is False
    client.cookies.set("vllm_webui_session", first)
    assert client.get("/api/auth/status").json()["authenticated"] is False


def test_logout_all_requires_login(client):
    _setup(client)
    client.cookies.clear()
    assert client.post("/api/auth/logout-all").status_code == 401


def test_session_ttl_follows_system_parameter(client):
    _setup(client)
    assert client.put(
        "/api/settings/parameters", json={"session_ttl_hours": 2}
    ).status_code == 200
    client.cookies.clear()
    resp = client.post("/api/auth/login", json={"username": USERNAME, "password": PASSWORD})
    assert "Max-Age=7200" in resp.headers["set-cookie"]
