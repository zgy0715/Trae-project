"""扩展一次性配对与令牌管理 API。"""

from datetime import timezone

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..api.deps import (
    AuthContext,
    ensure_allowed_origin,
    get_db_session,
    require_web_auth,
    require_web_context,
)
from ..api.responses import envelope, json_response
from ..core.errors import ApiError, not_found
from ..models import ExtensionToken
from ..services.auth import (
    add_audit,
    create_pairing_code,
    pair_extension,
    revoke_extension_token,
)

router = APIRouter(prefix="/extension", tags=["extension"])


class PairRequest(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    client_name: str = Field(default="未命名客户端", max_length=120)
    extension_version: str = Field(default="unknown", max_length=40)


def iso_utc(value):  # type: ignore[no-untyped-def]
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def token_out(token: ExtensionToken) -> dict:
    return {
        "token_id": token.id,
        "client_name": token.client_name,
        "extension_version": token.extension_version,
        "created_at": iso_utc(token.created_at),
        "last_used_at": iso_utc(token.last_used_at),
        "revoked_at": iso_utc(token.revoked_at),
    }


@router.post("/pairing-codes", status_code=201)
def create_pairing(
    request: Request,
    context: AuthContext = Depends(require_web_context),
    db: Session = Depends(get_db_session),
):
    settings = request.app.state.settings
    raw_code, pairing = create_pairing_code(
        db, context.user, settings.pairing_code_ttl_minutes
    )
    add_audit(
        db,
        context.user.id,
        "extension.pairing_code_created",
        "extension_pairing",
        pairing.id,
    )
    db.commit()
    return json_response(
        {
            "code": raw_code,
            "expires_at": iso_utc(pairing.expires_at),
        },
        request,
        status_code=201,
    )


@router.post("/pair", status_code=201)
def pair(
    payload: PairRequest,
    request: Request,
    db: Session = Depends(get_db_session),
):
    ensure_allowed_origin(request)
    settings = request.app.state.settings
    raw_token, token = pair_extension(
        db,
        payload.code,
        payload.client_name,
        payload.extension_version,
        settings.pairing_max_attempts,
        attempts=request.app.state.pairing_attempts,
        client_key=request.client.host if request.client else "unknown",
    )
    db.commit()
    return json_response(
        {
            "token": raw_token,
            "token_id": token.id,
            "api_base_url": settings.api_base_url,
        },
        request,
        status_code=201,
    )


@router.get("/tokens")
def list_tokens(
    request: Request,
    context: AuthContext = Depends(require_web_auth),
    db: Session = Depends(get_db_session),
) -> dict:
    tokens = db.scalars(
        select(ExtensionToken)
        .where(ExtensionToken.user_id == context.user.id)
        .order_by(ExtensionToken.created_at.desc())
    ).all()
    return envelope([token_out(token) for token in tokens], request)


@router.delete("/tokens/{token_id}", status_code=204)
def revoke_token(
    token_id: str,
    request: Request,
    context: AuthContext = Depends(require_web_context),
    db: Session = Depends(get_db_session),
) -> Response:
    token = db.scalar(
        select(ExtensionToken).where(
            ExtensionToken.id == token_id,
            ExtensionToken.user_id == context.user.id,
        )
    )
    if not token:
        raise not_found("扩展令牌不存在。")
    if token.revoked_at is None:
        revoke_extension_token(db, token)
        add_audit(
            db,
            context.user.id,
            "extension.token_revoked",
            "extension_token",
            token.id,
        )
    db.commit()
    return Response(status_code=204)
