"""跨视频卡片目录，先查询一页再取证据，不依赖视频列表上限。"""

from __future__ import annotations

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from ..models import Analysis, KnowledgeCard, Video
from .analysis_service import serialize_cards, video_brief
from .content_kind import KIND_PATTERNS, normalize_kind
from .personal_cards import personal_content


def page_cards(db: Session, owner_id: str, *, limit: int, offset: int,
    q: str = "", starred: bool = False, video_id: str | None = None,
    kind: str | None = None):
    conditions = [
        KnowledgeCard.owner_id == owner_id,
        Video.owner_id == owner_id,
        Analysis.owner_id == owner_id,
        Analysis.video_id == Video.id,
        KnowledgeCard.status != "hidden",
        or_(Analysis.status == "published",
            and_(Analysis.status == "superseded", personal_content())),
    ]
    if starred:
        conditions.append(KnowledgeCard.starred.is_(True))
    selected_kind = normalize_kind(kind or "")
    if selected_kind == "other":
        all_patterns = [pattern for patterns in KIND_PATTERNS.values() for pattern in patterns]
        conditions.append(~or_(*[Video.title.ilike(f"%{pattern}%") for pattern in all_patterns]))
    elif selected_kind:
        patterns = KIND_PATTERNS[selected_kind]
        conditions.append(or_(*[Video.title.ilike(f"%{pattern}%") for pattern in patterns]))
    if q.strip():
        escaped = q.strip()[:200].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        term = f"%{escaped}%"
        conditions.append(or_(*[field.ilike(term, escape="\\") for field in (
            KnowledgeCard.title, KnowledgeCard.user_title, KnowledgeCard.explanation,
            KnowledgeCard.user_explanation, KnowledgeCard.user_note, Video.title)]))

    query = (
        select(KnowledgeCard, Video, Analysis.status)
        .join(Video, Video.id == KnowledgeCard.video_id)
        .join(Analysis, Analysis.id == KnowledgeCard.analysis_id)
        .where(*conditions)
    )
    if video_id:
        query = query.where(Video.id == video_id)
    total = int(db.scalar(select(func.count()).select_from(query.subquery())) or 0)

    # 视频筛选条列出当前搜索条件下所有有卡片的视频，不能只看当前页的 30 条。
    facet_query = (
        select(Video.id, Video.title, Video.part_number, func.count(KnowledgeCard.id))
        .join(Video, Video.id == KnowledgeCard.video_id)
        .join(Analysis, Analysis.id == KnowledgeCard.analysis_id)
        .where(*conditions)
        .group_by(Video.id, Video.title, Video.part_number)
        .order_by(func.count(KnowledgeCard.id).desc(), Video.created_at.desc(), Video.id.desc())
    )
    facets = [
        {
            "video_id": facet_video_id,
            "title": facet_title,
            "part_number": facet_part_number,
            "count": int(count),
        }
        for facet_video_id, facet_title, facet_part_number, count in db.execute(facet_query).all()
    ]

    rows = db.execute(query.order_by(Video.created_at.desc(), Video.id.desc(),
        Analysis.published_at.desc(), KnowledgeCard.card_index.asc(), KnowledgeCard.id.asc()).limit(limit).offset(offset)).all()
    cards = {item["id"]: item for item in serialize_cards(db, [card for card, _, _ in rows])}
    return {"items": [{"card": {**cards[card.id], "previous_analysis": status == "superseded"},
        "video": video_brief(video)} for card, video, status in rows],
        "total": total, "limit": limit, "offset": offset, "facets": facets}
