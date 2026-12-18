"""账号、会话、扩展配对与审计用例。"""

import json
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.errors import ApiError, auth_required
from ..core.security import (
    generate_opaque_token,
    generate_pairing_code,
    hash_password,
    hash_secret,
    verify_password,
)
from ..models import (
    AuditLog,
    ExtensionPairing,
    ExtensionToken,
    User,
    UserSession,
    utcnow,
)


def create_user(db: Session, username: str, password: str) -> User:
    normalized = username.strip()
    if not normalized or not password:
        raise ApiError(400, "INVALID_USER_INPUT", "用户名和密码不能为空。")
    existing = db.scalar(select(User).where(User.username == normalized))
    if existing:
        raise ApiError(409, "USERNAME_TAKEN", "用户名已存在。")
    user = User(username=normalized, password_hash=hash_password(password))
    db.add(user)
    db.flush()
    return user


def check_registration_rate(
    attempts: dict[str, list[datetime]],
    client_key: str,
    max_attempts: int,
    window_minutes: int = 10,
) -> None:
    """按来源限流注册尝试，成功和失败都计数，避免公网被批量建号。"""
    cutoff = utcnow() - timedelta(minutes=window_minutes)
    recent = [item for item in attempts.get(client_key, []) if item >= cutoff]
    if len(recent) >= max_attempts:
        attempts[client_key] = recent
        raise ApiError(
            429,
            "REGISTRATION_RATE_LIMITED",
            f"注册尝试过多，请 {window_minutes} 分钟后再试。",
        )
    recent.append(utcnow())
    attempts[client_key] = recent


def _recent_login_attempts(
    attempts: dict[str, list[datetime]], client_key: str, window_minutes: int
) -> list[datetime]:
    cutoff = utcnow() - timedelta(minutes=window_minutes)
    recent = [item for item in attempts.get(client_key, []) if item >= cutoff]
    if recent:
        attempts[client_key] = recent
    else:
        attempts.pop(client_key, None)
    return recent


def check_login_rate(
    attempts: dict[str, list[datetime]],
    keys: list[str],
    max_attempts: int,
    window_minutes: int,
) -> None:
    """登录前检查来源 IP 与账号的失败次数，超限返回 429。"""
    for key in keys:
        if len(_recent_login_attempts(attempts, key, window_minutes)) >= max_attempts:
            raise ApiError(
                429,
                "LOGIN_RATE_LIMITED",
                f"登录尝试过多，请 {window_minutes} 分钟后再试。",
            )


def record_login_failure(
    attempts: dict[str, list[datetime]], keys: list[str], window_minutes: int
) -> None:
    now = utcnow()
    for key in keys:
        recent = _recent_login_attempts(attempts, key, window_minutes)
        recent.append(now)
        attempts[key] = recent


def clear_login_failures(attempts: dict[str, list[datetime]], keys: list[str]) -> None:
    for key in keys:
        attempts.pop(key, None)


def authenticate_user(db: Session, username: str, password: str) -> User:
    user = db.scalar(select(User).where(User.username == username.strip()))
    if not user or not verify_password(user.password_hash, password):
        raise ApiError(401, "AUTH_INVALID_CREDENTIALS", "用户名或密码错误。")
    return user


def create_user_session(
    db: Session, user: User, session_days: int
) -> tuple[str, UserSession]:
    raw = generate_opaque_token()
    row = UserSession(
        user_id=user.id,
        token_hash=hash_secret(raw),
        expires_at=utcnow() + timedelta(days=session_days),
    )
    db.add(row)
    db.flush()
    return raw, row


def resolve_session(db: Session, raw_token: str) -> tuple[UserSession, User]:
    row = db.scalar(
        select(UserSession).where(UserSession.token_hash == hash_secret(raw_token))
    )
    if not row or row.revoked_at is not None or row.expires_at <= utcnow():
        raise auth_required()
    user = db.get(User, row.user_id)
    if not user:
        raise auth_required()
    return row, user


def revoke_session(db: Session, row: UserSession) -> None:
    if row.revoked_at is None:
        row.revoked_at = utcnow()
        db.flush()


def create_pairing_code(
    db: Session, user: User, ttl_minutes: int
) -> tuple[str, ExtensionPairing]:
    raw_code = generate_pairing_code()
    pairing = ExtensionPairing(
        user_id=user.id,
        code_hash=hash_secret(raw_code),
        expires_at=utcnow() + timedelta(minutes=ttl_minutes),
    )
    db.add(pairing)
    db.flush()
    return raw_code, pairing


def _prune_pairing_attempts(
    attempts: dict[str, list[datetime]], client_key: str
) -> list[datetime]:
    cutoff = utcnow() - timedelta(minutes=5)
    kept = [item for item in attempts.get(client_key, []) if item >= cutoff]
    attempts[client_key] = kept
    return kept


def pair_extension(
    db: Session,
    code: str,
    client_name: str,
    extension_version: str,
    max_attempts: int,
    attempts: dict[str, list[datetime]] | None = None,
    client_key: str = "unknown",
) -> tuple[str, ExtensionToken]:
    tracker = attempts if attempts is not None else {}
    recent = _prune_pairing_attempts(tracker, client_key)
    if len(recent) >= max_attempts:
        raise ApiError(
            429,
            "PAIRING_RATE_LIMITED",
            "配对失败次数过多，请 5 分钟后重试或重新生成配对码。",
        )

    pairing = db.scalar(
        select(ExtensionPairing).where(
            ExtensionPairing.code_hash == hash_secret(code.strip())
        )
    )
    if not pairing:
        recent.append(utcnow())
        raise ApiError(400, "PAIRING_CODE_INVALID", "配对码无效或已过期。")

    now = utcnow()
    if pairing.attempts >= max_attempts:
        recent.append(now)
        db.commit()
        raise ApiError(429, "PAIRING_CODE_LOCKED", "配对码错误次数过多，请重新生成。")
    if pairing.consumed_at is not None:
        pairing.attempts += 1
        recent.append(now)
        db.commit()
        raise ApiError(400, "PAIRING_CODE_INVALID", "配对码已使用。")
    if pairing.expires_at <= now:
        pairing.attempts += 1
        recent.append(now)
        db.commit()
        raise ApiError(400, "PAIRING_CODE_INVALID", "配对码已过期。")

    raw_token = generate_opaque_token()
    token = ExtensionToken(
        user_id=pairing.user_id,
        token_hash=hash_secret(raw_token),
        client_name=client_name.strip()[:120] or "未命名客户端",
        extension_version=extension_version.strip()[:40] or "unknown",
    )
    pairing.consumed_at = now
    db.add(token)
    db.flush()
    tracker.pop(client_key, None)
    add_audit(
        db,
        pairing.user_id,
        "extension.paired",
        "extension_token",
        token.id,
        {"client_name": token.client_name},
    )
    return raw_token, token


def resolve_extension_token(db: Session, raw_token: str) -> tuple[ExtensionToken, User]:
    token = db.scalar(
        select(ExtensionToken).where(
            ExtensionToken.token_hash == hash_secret(raw_token)
        )
    )
    if not token or token.revoked_at is not None:
        raise ApiError(401, "TOKEN_REVOKED", "扩展令牌已失效，请重新配对。")
    user = db.get(User, token.user_id)
    if not user:
        raise ApiError(401, "TOKEN_REVOKED", "扩展令牌已失效，请重新配对。")
    token.last_used_at = utcnow()
    db.commit()  # GET 请求不会在路由层提交；令牌活跃时间必须在这里持久化。
    return token, user


def revoke_extension_token(db: Session, token: ExtensionToken) -> None:
    if token.revoked_at is None:
        token.revoked_at = utcnow()
        db.flush()


def add_audit(
    db: Session,
    owner_id: str,
    action: str,
    target_type: str,
    target_id: str | None,
    detail: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            owner_id=owner_id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            detail_json=json.dumps(detail or {}, ensure_ascii=False),
        )
    )
    db.flush()
