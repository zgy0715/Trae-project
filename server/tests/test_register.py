"""自助注册：默认开放、邀请码、关闭开关、限流与自动登录。"""

from sqlalchemy import select

from app.models import AuditLog, User
from conftest import WEB_ORIGIN


def register(
    client,
    username: str,
    password: str = "register-pass-123",
    invite_code: str | None = None,
    origin: str = WEB_ORIGIN,
):
    body = {"username": username, "password": password}
    if invite_code is not None:
        body["invite_code"] = invite_code
    return client.post("/api/v1/auth/register", json=body, headers={"Origin": origin})


def test_register_creates_account_and_session(client, app):
    response = register(client, "new_user", "register-pass-123")
    assert response.status_code == 201, response.text
    payload = response.json()["data"]
    assert payload["user"]["username"] == "new_user"
    assert payload["csrf_token"]
    assert "knowflow_session=" in response.headers.get("set-cookie", "")

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["data"]["user"]["username"] == "new_user"

    with app.state.session_factory() as db:
        user = db.scalar(select(User).where(User.username == "new_user"))
        assert user is not None
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.owner_id == user.id, AuditLog.action == "auth.registered"
            )
        )
        assert audit is not None


def test_register_rejects_duplicate_username(client, make_user):
    make_user("taken")
    response = register(client, "taken", "register-pass-123")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "USERNAME_TAKEN"


def test_register_validates_username_and_password(client):
    short_password = register(client, "valid_name", "short")
    assert short_password.status_code == 400
    assert short_password.json()["error"]["code"] == "INVALID_REGISTER_INPUT"

    bad_username = register(client, "a", "register-pass-123")
    assert bad_username.status_code == 400
    assert bad_username.json()["error"]["code"] == "INVALID_REGISTER_INPUT"

    spaced = register(client, "bad name", "register-pass-123")
    assert spaced.status_code == 400


def test_register_can_be_disabled(client, app):
    app.state.settings.allow_registration = False
    response = register(client, "closed_user", "register-pass-123")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "REGISTRATION_DISABLED"

    info = client.get("/api/v1/auth/registration")
    assert info.status_code == 200
    assert info.json()["data"] == {"enabled": False, "invite_required": False}


def test_register_requires_invite_code(client, app):
    app.state.settings.registration_invite_code = "open-sesame"
    info = client.get("/api/v1/auth/registration")
    assert info.json()["data"]["invite_required"] is True

    missing = register(client, "invite_user", "register-pass-123")
    assert missing.status_code == 403
    assert missing.json()["error"]["code"] == "REGISTRATION_INVITE_INVALID"

    wrong = register(client, "invite_user", "register-pass-123", invite_code="nope")
    assert wrong.status_code == 403

    ok = register(
        client, "invite_user", "register-pass-123", invite_code="open-sesame"
    )
    assert ok.status_code == 201, ok.text


def test_register_is_rate_limited(client, app, make_user):
    make_user("taken")
    app.state.settings.registration_max_attempts = 2

    assert register(client, "taken", "register-pass-123").status_code == 409
    assert register(client, "taken", "register-pass-123").status_code == 409
    limited = register(client, "taken", "register-pass-123")
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "REGISTRATION_RATE_LIMITED"


def test_register_rejects_foreign_origin(client):
    response = register(
        client, "evil_user", "register-pass-123", origin="http://evil.example"
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "ORIGIN_NOT_ALLOWED"
