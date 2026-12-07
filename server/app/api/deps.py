"""认证依赖：Web 会话 Cookie 或扩展 Bearer 令牌。"""

import secrets
from dataclasses import dataclass
from typing import Literal

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from ..core.errors import ApiError, auth_required
from ..models import ExtensionToken, User, UserSession
from ..services.auth import resolve_extension_token, resolve_session


@dataclass
class AuthContext:
    user: User
    kind: Literal["web", "extension"]
    raw_token: str
    session: UserSession | None = None
    extension_token: ExtensionToken | None = None


def get_db_session(request: Request):
    session_factory = request.app.state.session_factory
    db = session_factory()
    try:
        yield db
    finally:
        db.close()


def _bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        return None
    token = header[7:].strip()
    return token or None


def get_auth_context(
    request: Request,
    db: Session = Depends(get_db_session),
) -> AuthContext:
    bearer = _bearer_token(request)
    if bearer:
        token_row, user = resolve_extension_token(db, bearer)
        return AuthContext(
            user=user,
            kind="extension",
            raw_token=bearer,
            extension_token=token_row,
        )

    settings = request.app.state.settings
    cookie = request.cookies.get(settings.session_cookie_name)
    if cookie:
        session_row, user = resolve_session(db, cookie)
        return AuthContext(
            user=user,
            kind="web",
            raw_token=cookie,
            session=session_row,
        )

    raise auth_required()


def ensure_allowed_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if not origin:
        return
    settings = request.app.state.settings
    if origin not in settings.allowed_origins:
        raise ApiError(403, "ORIGIN_NOT_ALLOWED", "该 Origin 不在白名单内。")


def require_csrf(
    request: Request,
    context: AuthContext = Depends(get_auth_context),
) -> AuthContext:
    if context.kind == "extension":
        return context

    ensure_allowed_origin(request)
    settings = request.app.state.settings
    header = request.headers.get("x-csrf-token")
    cookie = request.cookies.get(settings.csrf_cookie_name)
    if not header or not cookie or not secrets.compare_digest(header, cookie):
        raise ApiError(403, "CSRF_INVALID", "CSRF 校验失败，请刷新页面后重试。")
    return context


def require_web_auth(
    context: AuthContext = Depends(get_auth_context),
) -> AuthContext:
    if context.kind != "web":
        raise ApiError(403, "WEB_SESSION_REQUIRED", "该操作需要 Web 登录会话。")
    return context


def require_web_context(
    request: Request,
    context: AuthContext = Depends(require_csrf),
) -> AuthContext:
    if context.kind != "web":
        raise ApiError(403, "WEB_SESSION_REQUIRED", "该操作需要 Web 登录会话。")
    return context
