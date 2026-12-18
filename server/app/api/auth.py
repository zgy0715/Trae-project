"""账号与会话 API。"""

import re
from datetime import timezone

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, ensure_allowed_origin, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..core.errors import ApiError
from ..core.security import generate_csrf_token
from ..models import User
from ..models.entities import utcnow
from ..services.auth import (
    add_audit,
    authenticate_user,
    check_login_rate,
    check_registration_rate,
    clear_login_failures,
    create_user,
    create_user_session,
    record_login_failure,
    revoke_extension_token,
    revoke_session,
)

router = APIRouter(prefix="/auth", tags=["auth"])

_USERNAME_PATTERN = re.compile(r"^[\w.-]{2,32}$", re.UNICODE)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class RegisterRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    invite_code: str | None = Field(default=None, max_length=64)


def iso_utc(value):  # type: ignore[no-untyped-def]
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def user_out(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "created_at": iso_utc(user.created_at),
    }


def _set_session_cookies(
    response: Response, settings, raw_session: str, csrf_token: str
) -> None:  # type: ignore[no-untyped-def]
    response.set_cookie(
        settings.session_cookie_name,
        raw_session,
        max_age=settings.session_max_age_seconds,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )
    response.set_cookie(
        settings.csrf_cookie_name,
        csrf_token,
        max_age=settings.session_max_age_seconds,
        httponly=False,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


@router.post("/login")
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db_session),
) -> dict:
    ensure_allowed_origin(request)
    settings = request.app.state.settings
    host = request.client.host if request.client else "unknown"
    rate_keys = [
        f"ip:{host}",
        f"user:{payload.username.strip().lower()[:64]}",
    ]
    attempts = request.app.state.login_attempts
    check_login_rate(
        attempts,
        rate_keys,
        settings.login_max_attempts,
        settings.login_window_minutes,
    )
    try:
        user = authenticate_user(db, payload.username, payload.password)
    except ApiError:
        record_login_failure(attempts, rate_keys, settings.login_window_minutes)
        raise
    clear_login_failures(attempts, rate_keys)
    raw_session, _session = create_user_session(db, user, settings.session_days)
    csrf_token = generate_csrf_token()
    db.commit()

    _set_session_cookies(response, settings, raw_session, csrf_token)
    return envelope({"user": user_out(user), "csrf_token": csrf_token}, request)


@router.get("/registration")
def registration_info(request: Request) -> dict:
    settings = request.app.state.settings
    return envelope(
        {
            "enabled": settings.allow_registration,
            "invite_required": bool(settings.registration_invite_code.strip()),
        },
        request,
    )


@router.post("/register", status_code=201)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db_session),
) -> dict:
    ensure_allowed_origin(request)
    settings = request.app.state.settings
    if not settings.allow_registration:
        raise ApiError(
            403, "REGISTRATION_DISABLED", "管理员未开放注册，请使用已有账号或联系管理员。"
        )

    check_registration_rate(
        request.app.state.registration_attempts,
        request.client.host if request.client else "unknown",
        settings.registration_max_attempts,
    )

    username = payload.username.strip()
    if not _USERNAME_PATTERN.match(username):
        raise ApiError(
            400,
            "INVALID_REGISTER_INPUT",
            "用户名需为 2–32 个字符，可用中文、字母、数字、下划线、点和短横线。",
        )
    if len(payload.password) < 8:
        raise ApiError(400, "INVALID_REGISTER_INPUT", "密码至少需要 8 个字符。")

    expected_invite = settings.registration_invite_code.strip()
    if expected_invite and (payload.invite_code or "").strip() != expected_invite:
        raise ApiError(403, "REGISTRATION_INVITE_INVALID", "邀请码不正确。")

    user = create_user(db, username, payload.password)
    add_audit(
        db, user.id, "auth.registered", "user", user.id, {"username": user.username}
    )
    raw_session, _session = create_user_session(db, user, settings.session_days)
    csrf_token = generate_csrf_token()
    db.commit()

    _set_session_cookies(response, settings, raw_session, csrf_token)
    return envelope({"user": user_out(user), "csrf_token": csrf_token}, request)


@router.post("/logout", status_code=204)
def logout(
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
) -> Response:
    if context.kind == "web" and context.session is not None:
        revoke_session(db, context.session)
    elif context.kind == "extension" and context.extension_token is not None:
        revoke_extension_token(db, context.extension_token)
    db.commit()

    settings = request.app.state.settings
    response = Response(status_code=204)
    response.delete_cookie(settings.session_cookie_name, path="/")
    response.delete_cookie(settings.csrf_cookie_name, path="/")
    return response


@router.get("/me")
def me(
    request: Request,
    context: AuthContext = Depends(get_auth_context),
) -> dict:
    return envelope(
        {
            "user": user_out(context.user),
            "auth_kind": context.kind,
            "server_time": iso_utc(utcnow()),
        },
        request,
    )
