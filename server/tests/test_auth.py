from sqlalchemy import select

from app.models import UserSession, utcnow
from conftest import WEB_ORIGIN, login, web_headers


def test_login_me_logout(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["data"]["user"]["username"] == "alice"
    assert me.json()["data"]["auth_kind"] == "web"

    logout = client.post("/api/v1/auth/logout", headers=web_headers(csrf))
    assert logout.status_code == 204
    assert client.get("/api/v1/auth/me").status_code == 401


def test_wrong_password_rejected(client, make_user):
    make_user("alice")
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "wrong"},
        headers={"Origin": WEB_ORIGIN},
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AUTH_INVALID_CREDENTIALS"


def test_login_failures_are_rate_limited(client, app, make_user):
    make_user("alice")
    app.state.settings.login_max_attempts = 2
    headers = {"Origin": WEB_ORIGIN}

    for _ in range(2):
        failed = client.post(
            "/api/v1/auth/login",
            json={"username": "alice", "password": "wrong"},
            headers=headers,
        )
        assert failed.status_code == 401

    blocked = client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "correct-password-123"},
        headers=headers,
    )
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "LOGIN_RATE_LIMITED"


def test_successful_login_clears_failure_count(client, app, make_user):
    make_user("alice")
    app.state.settings.login_max_attempts = 2
    headers = {"Origin": WEB_ORIGIN}

    wrong = {"username": "alice", "password": "wrong"}
    right = {"username": "alice", "password": "correct-password-123"}
    assert client.post("/api/v1/auth/login", json=wrong, headers=headers).status_code == 401
    assert client.post("/api/v1/auth/login", json=right, headers=headers).status_code == 200
    assert client.post("/api/v1/auth/login", json=wrong, headers=headers).status_code == 401
    assert client.post("/api/v1/auth/login", json=right, headers=headers).status_code == 200


def test_csrf_required_for_cookie_writes(client, make_user):
    make_user("alice")
    login(client, "alice")

    response = client.post(
        "/api/v1/extension/pairing-codes",
        headers={"Origin": WEB_ORIGIN},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "CSRF_INVALID"


def test_non_whitelisted_origin_rejected(client, make_user):
    make_user("alice")
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "correct-password-123"},
        headers={"Origin": "http://evil.example"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "ORIGIN_NOT_ALLOWED"


def test_session_expiry(client, app, make_user):
    make_user("alice")
    login(client, "alice")
    with app.state.session_factory() as db:
        session = db.scalar(select(UserSession))
        assert session is not None
        session.expires_at = utcnow()
        db.commit()

    assert client.get("/api/v1/auth/me").status_code == 401


def test_session_cookie_is_httponly(client, make_user):
    make_user("alice")
    response = client.post(
        "/api/v1/auth/login",
        json={"username": "alice", "password": "correct-password-123"},
        headers={"Origin": WEB_ORIGIN},
    )
    set_cookie = response.headers.get("set-cookie", "")
    assert "knowflow_session=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie


def test_cors_allows_only_whitelisted_origins(client):
    allowed = client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": WEB_ORIGIN,
            "Access-Control-Request-Method": "POST",
        },
    )
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == WEB_ORIGIN

    denied = client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": "http://evil.example",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert denied.status_code == 400
