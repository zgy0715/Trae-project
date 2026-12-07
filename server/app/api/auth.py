"""账号与会话 API。"""

from datetime import timezone

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, ensure_allowed_origin, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..core.security import generate_csrf_token
from ..models import User
from ..models.entities import utcnow
from ..services.auth import (
    authenticate_user,
    create_user_session,
    revoke_extension_token,
    revoke_session,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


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


@router.post("/login")
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db_session),
) -> dict:
    ensure_allowed_origin(request)
    user = authenticate_user(db, payload.username, payload.password)
    settings = request.app.state.settings
    raw_session, _session = create_user_session(db, user, settings.session_days)
    csrf_token = generate_csrf_token()
    db.commit()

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
