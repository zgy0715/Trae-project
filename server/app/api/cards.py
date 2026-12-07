"""知识卡片用户字段与证据 API。"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..core.errors import ApiError, not_found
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


def get_owned_card(db: Session, owner_id: str, card_id: str) -> KnowledgeCard:
    card = db.scalar(
        select(KnowledgeCard).where(
            KnowledgeCard.id == card_id,
            KnowledgeCard.owner_id == owner_id,
        )
    )
    if card is None:
        raise not_found("卡片不存在。")
    return card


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

    card = get_owned_card(db, context.user.id, card_id)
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
    card = get_owned_card(db, context.user.id, card_id)
    video = db.get(Video, card.video_id)
    if video is None or video.owner_id != context.user.id:
        raise not_found("卡片不存在。")
    return envelope(
        {
            "card": card_out(card, card_evidence(db, card)),
            "video": video_brief(video),
        },
        request,
    )
