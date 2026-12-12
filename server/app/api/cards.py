"""知识卡片用户字段与证据 API。"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..core.errors import ApiError
from ..db import get_owned_or_404
from ..models import KnowledgeCard, Video, utcnow
from ..services.analysis_service import (
    card_evidence,
    card_out,
    video_brief,
)
from ..services.personal_cards import hidden_cards
from ..services.card_catalog import page_cards

router = APIRouter(tags=["cards"])


class CardPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_title: str | None = Field(default=None, max_length=200)
    user_explanation: str | None = Field(default=None, max_length=20_000)
    user_note: str | None = Field(default=None, max_length=20_000)
    starred: bool | None = None
    status: Literal["suggested", "published", "hidden"] | None = None


@router.get("/cards")
def list_cards(request: Request, limit: int = 30, offset: int = 0, q: str = "",
    starred: bool = False, video_id: str | None = None, kind: str = "",
    context: AuthContext = Depends(get_auth_context), db: Session = Depends(get_db_session)):
    return envelope(page_cards(db, context.user.id, limit=max(1, min(limit, 100)),
        offset=max(0, offset), q=q, starred=starred, video_id=video_id,
        kind=kind), request)


@router.get("/cards/hidden")
def list_hidden_cards(
    request: Request,
    limit: int = 20,
    offset: int = 0,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    return envelope(
        hidden_cards(db, context.user.id, limit=max(1, min(limit, 100)), offset=max(0, offset)),
        request,
    )


@router.patch("/cards/{card_id}")
def patch_card(
    card_id: str,
    payload: CardPatch,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
) -> dict:
    fields = payload.model_fields_set
    if not fields:
        raise ApiError(400, "INVALID_CARD_PATCH", "至少提供一个可修改字段。")
    if any(field in fields and getattr(payload, field) is None for field in ("starred", "status")):
        raise ApiError(422, "INVALID_CARD_PATCH", "收藏与隐藏状态不能为空。")

    card = get_owned_or_404(
        db, KnowledgeCard, context.user.id, card_id, message="卡片不存在。"
    )
    for field in fields:
        setattr(card, field, getattr(payload, field))
    card.updated_at = utcnow()
    db.commit()
    return envelope(card_out(card, card_evidence(db, card)), request)


@router.get("/cards/{card_id}/evidence")
def get_card_evidence(
    card_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    card = get_owned_or_404(
        db, KnowledgeCard, context.user.id, card_id, message="卡片不存在。"
    )
    video = get_owned_or_404(
        db, Video, context.user.id, card.video_id, message="卡片不存在。"
    )
    return envelope(
        {
            "card": card_out(card, card_evidence(db, card)),
            "video": video_brief(video),
        },
        request,
    )
