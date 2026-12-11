"""用户自己的整理保留原卡片和字幕身份，不自动搬到新生成的卡片。"""

from __future__ import annotations

from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from ..models import Analysis, KnowledgeCard, Video


def personal_content():
    return or_(
        KnowledgeCard.starred.is_(True),
        KnowledgeCard.user_title.is_not(None),
        KnowledgeCard.user_explanation.is_not(None),
        KnowledgeCard.user_note.is_not(None),
        KnowledgeCard.status == "published",
    )


def visible_cards(
    db: Session, video: Video, *, previous_only: bool = False
) -> list[KnowledgeCard]:
    previous = and_(Analysis.status == "superseded", personal_content())
    return list(db.scalars(
        select(KnowledgeCard)
        .join(Analysis, Analysis.id == KnowledgeCard.analysis_id)
        .where(
            KnowledgeCard.owner_id == video.owner_id,
            KnowledgeCard.video_id == video.id,
            Analysis.owner_id == video.owner_id,
            Analysis.video_id == video.id,
            KnowledgeCard.status != "hidden",
            previous if previous_only else or_(Analysis.status == "published", previous),
        )
        .order_by(Analysis.published_at.desc(), KnowledgeCard.card_index.asc(), KnowledgeCard.id.asc())
    ).all())


def hidden_cards(
    db: Session, owner_id: str, *, limit: int, offset: int
) -> dict[str, Any]:
    query = (
        select(KnowledgeCard, Video)
        .join(Video, Video.id == KnowledgeCard.video_id)
        .join(Analysis, Analysis.id == KnowledgeCard.analysis_id)
        .where(
            KnowledgeCard.owner_id == owner_id,
            Video.owner_id == owner_id,
            Analysis.owner_id == owner_id,
            Analysis.video_id == Video.id,
            Analysis.status.in_(("published", "superseded")),
            KnowledgeCard.status == "hidden",
        )
    )
    total = int(db.scalar(select(func.count()).select_from(query.subquery())) or 0)
    rows = db.execute(
        query.order_by(KnowledgeCard.updated_at.desc(), KnowledgeCard.id.asc())
        .limit(limit).offset(offset)
    ).all()
    return {
        "items": [
            {
                "card_id": card.id,
                "video_id": video.id,
                "title": card.user_title if card.user_title is not None else card.title,
                "video_title": video.title,
                "hidden_at": card.updated_at.isoformat() + "Z",
            }
            for card, video in rows
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }
