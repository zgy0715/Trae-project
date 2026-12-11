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

router = APIRouter(tags=["cards"])


class CardPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_title: str | None = Field(default=None, max_length=200)
    user_explanation: str | None = None
    user_note: str | None = None
    starred: bool | None = None
    status: Literal["suggested", "published", "hidden"] | None = None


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
