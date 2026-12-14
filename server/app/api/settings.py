"""设置 API：按账号的模型配置（不返回密钥明文）。"""

from __future__ import annotations

from datetime import timezone

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_db_session, require_web_auth, require_web_context
from ..api.responses import envelope
from ..core.errors import ApiError
from ..models import UserLlmConfig
from ..services.auth import add_audit
from ..services.llm import (
    KEY_OPTIONAL_PROVIDERS,
    LlmConfig,
    LlmError,
    server_llm_config,
)
from ..services.user_llm import (
    PRESETS,
    LlmConfigError,
    decrypt_api_key,
    delete_user_llm_config,
    normalize_api_key,
    normalize_base_url,
    normalize_model,
    normalize_provider,
    preset_out,
    probe_llm_config,
    save_user_llm_config,
)

router = APIRouter(prefix="/settings", tags=["settings"])


def iso_utc(value):  # type: ignore[no-untyped-def]
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def personal_out(row: UserLlmConfig | None) -> dict | None:
    if row is None:
        return None
    return {
        "provider": row.provider,
        "base_url": row.base_url,
        "model": row.model,
        "json_mode": bool(row.json_mode),
        "key_set": bool(row.api_key_encrypted),
        "key_hint": row.api_key_hint,
        "updated_at": iso_utc(row.updated_at),
    }


def settings_out(db: Session, settings, owner_id: str) -> dict:  # type: ignore[no-untyped-def]
    row = db.get(UserLlmConfig, owner_id)
    server = server_llm_config(settings)
    return {
        "source": "personal" if row is not None else "server",
        "personal": personal_out(row),
        "server": {
            "provider": server.provider,
            "model": server.model,
            "configured": bool(server.api_key)
            or server.provider in KEY_OPTIONAL_PROVIDERS,
        },
        "presets": [preset_out(item) for item in PRESETS],
    }


class LlmConfigUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: str = Field(min_length=1, max_length=32)
    base_url: str = Field(min_length=1, max_length=500)
    model: str = Field(min_length=1, max_length=120)
    json_mode: bool = True
    # 省略/null 表示保留原 Key；空字符串表示清除。
    api_key: str | None = Field(default=None, max_length=500)


def _settings(request: Request):  # type: ignore[no-untyped-def]
    return request.app.state.settings


@router.get("/llm")
def get_llm_settings(
    request: Request,
    context: AuthContext = Depends(require_web_auth),
    db: Session = Depends(get_db_session),
):
    return envelope(settings_out(db, _settings(request), context.user.id), request)


@router.put("/llm")
def put_llm_settings(
    payload: LlmConfigUpdate,
    request: Request,
    context: AuthContext = Depends(require_web_context),
    db: Session = Depends(get_db_session),
):
    try:
        row = save_user_llm_config(
            db,
            _settings(request),
            context.user.id,
            provider=payload.provider,
            base_url=payload.base_url,
            model=payload.model,
            api_key=payload.api_key,
            json_mode=payload.json_mode,
        )
    except LlmConfigError as exc:
        raise ApiError(422, exc.code, exc.detail) from exc
    add_audit(
        db,
        context.user.id,
        "llm.config_updated",
        "user_llm_config",
        context.user.id,
        {"provider": row.provider, "model": row.model},
    )
    db.commit()
    return envelope(settings_out(db, _settings(request), context.user.id), request)


@router.delete("/llm")
def delete_llm_settings(
    request: Request,
    context: AuthContext = Depends(require_web_context),
    db: Session = Depends(get_db_session),
):
    delete_user_llm_config(db, context.user.id)
    add_audit(
        db,
        context.user.id,
        "llm.config_cleared",
        "user_llm_config",
        context.user.id,
    )
    db.commit()
    return envelope(settings_out(db, _settings(request), context.user.id), request)


@router.post("/llm/test")
def test_llm_settings(
    payload: LlmConfigUpdate,
    request: Request,
    context: AuthContext = Depends(require_web_context),
    db: Session = Depends(get_db_session),
):
    settings = _settings(request)
    try:
        provider = normalize_provider(payload.provider)
        base_url = normalize_base_url(payload.base_url)
        model = normalize_model(payload.model)
        if payload.api_key is None:
            row = db.get(UserLlmConfig, context.user.id)
            same_personal_target = (
                row is not None
                and row.provider == provider
                and row.base_url.rstrip("/") == base_url.rstrip("/")
            )
            if same_personal_target and row.api_key_encrypted:
                api_key = decrypt_api_key(settings, row.api_key_encrypted)
            else:
                server = server_llm_config(settings)
                # 服务端/个人 Key 只允许发往原来保存的同一地址，避免被自定义 URL 带走。
                same_server_target = (
                    provider == server.provider
                    and base_url.rstrip("/") == server.base_url.rstrip("/")
                )
                api_key = server.api_key if same_server_target else None
        else:
            clean_key = normalize_api_key(payload.api_key)
            api_key = clean_key or None
        # 等待外部模型期间不占 SQLite 事务；审计在探测结束后再写。
        db.rollback()
        result = probe_llm_config(
            LlmConfig(
                provider=provider,
                base_url=base_url,
                model=model,
                api_key=api_key,
                json_mode=payload.json_mode,
                source="personal",
            )
        )
    except LlmConfigError as exc:
        raise ApiError(422, exc.code, exc.detail) from exc
    except LlmError as exc:
        raise ApiError(502, exc.code, exc.detail) from exc
    add_audit(
        db,
        context.user.id,
        "llm.config_tested",
        "user_llm_config",
        context.user.id,
        {"provider": provider, "model": model, "ok": True},
    )
    db.commit()
    return envelope(
        {
            "ok": True,
            "model": result.model,
            "latency_ms": result.latency_ms,
            "reply": result.reply,
        },
        request,
    )
