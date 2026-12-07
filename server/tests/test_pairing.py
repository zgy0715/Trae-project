from sqlalchemy import select

from app.models import ExtensionPairing, ExtensionToken, utcnow
from conftest import (
    EXTENSION_ORIGIN,
    WEB_ORIGIN,
    extension_headers,
    login,
    pair_extension,
    web_headers,
)


def test_pair_once_and_use_token(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")

    code_response = client.post(
        "/api/v1/extension/pairing-codes", headers=web_headers(csrf)
    )
    assert code_response.status_code == 201
    code = code_response.json()["data"]["code"]
    assert len(code) == 8

    pair = client.post(
        "/api/v1/extension/pair",
        json={"code": code, "client_name": "chrome", "extension_version": "0.1.0"},
        headers={"Origin": EXTENSION_ORIGIN},
    )
    assert pair.status_code == 201, pair.text
    token = pair.json()["data"]["token"]
    assert pair.json()["data"]["token_id"]
    assert pair.json()["data"]["api_base_url"].endswith("/api/v1")

    me = client.get("/api/v1/auth/me", headers=extension_headers(token))
    assert me.status_code == 200
    assert me.json()["data"]["auth_kind"] == "extension"

    reuse = client.post(
        "/api/v1/extension/pair",
        json={"code": code, "client_name": "chrome", "extension_version": "0.1.0"},
        headers={"Origin": EXTENSION_ORIGIN},
    )
    assert reuse.status_code == 400
    assert reuse.json()["error"]["code"] == "PAIRING_CODE_INVALID"


def test_pairing_code_is_hashed_and_expires(client, app, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    response = client.post(
        "/api/v1/extension/pairing-codes", headers=web_headers(csrf)
    )
    code = response.json()["data"]["code"]
    with app.state.session_factory() as db:
        pairing = db.scalar(select(ExtensionPairing))
        assert pairing is not None
        assert pairing.code_hash != code
        pairing.expires_at = utcnow()
        db.commit()

    pair = client.post(
        "/api/v1/extension/pair",
        json={"code": code, "client_name": "chrome", "extension_version": "0.1.0"},
        headers={"Origin": EXTENSION_ORIGIN},
    )
    assert pair.status_code == 400
    assert pair.json()["error"]["code"] == "PAIRING_CODE_INVALID"

    # D-12：失败次数必须持久化，而不是只读字段。
    with app.state.session_factory() as db:
        pairing = db.scalar(select(ExtensionPairing))
        assert pairing is not None
        assert pairing.attempts == 1
        pairing.attempts = 5
        db.commit()

    locked = client.post(
        "/api/v1/extension/pair",
        json={"code": code, "client_name": "chrome", "extension_version": "0.1.0"},
        headers={"Origin": EXTENSION_ORIGIN},
    )
    assert locked.status_code == 429
    assert locked.json()["error"]["code"] == "PAIRING_CODE_LOCKED"


def test_extension_get_persists_last_used_at(client, app, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    token = pair_extension(client, csrf)

    me = client.get("/api/v1/auth/me", headers=extension_headers(token))
    assert me.status_code == 200

    with app.state.session_factory() as db:
        row = db.scalar(select(ExtensionToken))
        assert row is not None
        assert row.last_used_at is not None


def test_token_list_and_revoke_are_immediate(client, app, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    token = pair_extension(client, csrf)

    tokens = client.get("/api/v1/extension/tokens")
    assert tokens.status_code == 200
    token_rows = tokens.json()["data"]
    assert len(token_rows) == 1
    assert token_rows[0]["token_id"]
    assert "token" not in token_rows[0]

    revoked = client.delete(
        f"/api/v1/extension/tokens/{token_rows[0]['token_id']}",
        headers=web_headers(csrf),
    )
    assert revoked.status_code == 204
    assert client.get("/api/v1/auth/me", headers=extension_headers(token)).status_code == 401


def test_pairing_origin_must_be_whitelisted(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    response = client.post(
        "/api/v1/extension/pairing-codes", headers=web_headers(csrf)
    )
    code = response.json()["data"]["code"]

    pair = client.post(
        "/api/v1/extension/pair",
        json={"code": code, "client_name": "chrome", "extension_version": "0.1.0"},
        headers={"Origin": "http://evil.example"},
    )
    assert pair.status_code == 403
    assert pair.json()["error"]["code"] == "ORIGIN_NOT_ALLOWED"


def test_wrong_pairing_attempts_are_limited(client):
    for _ in range(5):
        response = client.post(
            "/api/v1/extension/pair",
            json={
                "code": "WRONG123",
                "client_name": "chrome",
                "extension_version": "0.1.0",
            },
            headers={"Origin": EXTENSION_ORIGIN},
        )
        assert response.status_code == 400

    limited = client.post(
        "/api/v1/extension/pair",
        json={
            "code": "WRONG123",
            "client_name": "chrome",
            "extension_version": "0.1.0",
        },
        headers={"Origin": EXTENSION_ORIGIN},
    )
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "PAIRING_RATE_LIMITED"


def test_tokens_are_isolated_between_users(client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    pair_extension(client, alice_csrf)

    bob_client = client.__class__(client.app)
    with bob_client:
        login(bob_client, "bob")
        tokens = bob_client.get("/api/v1/extension/tokens")
        assert tokens.status_code == 200
        assert tokens.json()["data"] == []
