"""视频列表先在数据库筛选和分页，再为当页构建详情。"""

from __future__ import annotations

from typing import Any

from sqlalchemy import and_, case, func, not_, or_, select
from sqlalchemy.orm import Session

from ..core.errors import ApiError
from ..models import (
    Analysis,
    AnalysisJob,
    KnowledgeBase,
    KnowledgeBaseVideo,
    QaThread,
    SubtitleTrack,
    TranscriptSegment,
    Video,
    WatchlistItem,
)
from .analysis_service import video_list_item


def catalog_conditions(owner_id: str):
    active = select(AnalysisJob.id).where(
        AnalysisJob.owner_id == owner_id, AnalysisJob.video_id == Video.id,
        AnalysisJob.status.in_(("queued", "running")),
    ).exists()
    published = select(Analysis.id).where(
        Analysis.owner_id == owner_id, Analysis.video_id == Video.id, Analysis.status == "published",
    ).exists()
    last_status = select(AnalysisJob.status).where(
        AnalysisJob.owner_id == owner_id, AnalysisJob.video_id == Video.id,
    ).order_by(AnalysisJob.created_at.desc(), AnalysisJob.id.desc()).limit(1).correlate(Video).scalar_subquery()
    subtitle = select(SubtitleTrack.id).where(
        SubtitleTrack.owner_id == owner_id, SubtitleTrack.video_id == Video.id,
    ).exists()
    watching = select(WatchlistItem.id).where(
        WatchlistItem.owner_id == owner_id, WatchlistItem.video_id == Video.id,
    ).exists()
    failed = and_(not_(active), not_(published), last_status == "failed")
    return {
        "all": Video.owner_id == owner_id,
        "done": and_(not_(active), published),
        "running": active,
        "failed": failed,
        "no_subtitle": not_(subtitle),
        "watchlist": watching,
        "idle": and_(not_(active), not_(published), or_(last_status.is_(None), last_status != "failed")),
        "queued": select(AnalysisJob.id).where(AnalysisJob.owner_id == owner_id,
            AnalysisJob.video_id == Video.id, AnalysisJob.status == "queued").exists(),
        "processing": select(AnalysisJob.id).where(AnalysisJob.owner_id == owner_id,
            AnalysisJob.video_id == Video.id, AnalysisJob.status == "running").exists(),
    }


def page_videos(db: Session, owner_id: str, *, limit: int, offset: int,
    q: str = "", status: str = "", filter_name: str = "all",
    sort_name: str = "created", kb_id: str | None = None) -> dict[str, Any]:
    filters = catalog_conditions(owner_id)
    if filter_name not in filters and filter_name != "archived":
        raise ApiError(400, "FILTER_INVALID", "这个筛选条件不可用，请重新选择。")
    if sort_name not in ("created", "title"):
        raise ApiError(400, "SORT_INVALID", "排序方式不可用。")
    base = [Video.owner_id == owner_id]
    if kb_id:
        base.append(
            select(KnowledgeBaseVideo.id).where(
                KnowledgeBaseVideo.owner_id == owner_id,
                KnowledgeBaseVideo.kb_id == kb_id,
                KnowledgeBaseVideo.video_id == Video.id,
            ).exists()
        )
    keyword = q.strip()[:200]
    if keyword:
        escaped = keyword.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        base.append(or_(Video.title.ilike(f"%{escaped}%", escape="\\"), Video.video_key.ilike(f"%{escaped}%", escape="\\")))
    if status:
        mapping = {"succeeded": "done", "none": "idle", "processing": "processing", "queued": "queued", "failed": "failed"}
        if status not in mapping:
            raise ApiError(400, "FILTER_INVALID", "解析状态不可用，请重新选择。")
        base.append(filters[mapping[status]])
    active = [*base, Video.archived_at.is_(None)]
    archived = [*base, Video.archived_at.is_not(None)]
    names = ["all", "done", "running", "failed", "no_subtitle", "watchlist", "idle"]
    aggregates = db.execute(select(*[
        func.coalesce(func.sum(case((filters[name], 1), else_=0)), 0).label(name) for name in names
    ]).select_from(Video).where(*active)).one()
    counts = {name: int(getattr(aggregates, name)) for name in names}
    counts["archived"] = int(
        db.scalar(select(func.count()).select_from(Video).where(*archived)) or 0
    )
    query = (
        select(Video).where(*archived)
        if filter_name == "archived"
        else select(Video).where(*active, filters[filter_name])
    )
    total = int(db.scalar(select(func.count()).select_from(query.subquery())) or 0)
    order = (
        (Video.title.asc(), Video.id.asc())
        if sort_name == "title"
        else (Video.created_at.desc(), Video.id.desc())
    )
    videos = db.scalars(query.order_by(*order).limit(limit).offset(offset)).all()
    video_ids = [video.id for video in videos]
    kb_names: dict[str, list[str]] = {}
    if video_ids:
        rows = db.execute(
            select(KnowledgeBaseVideo.video_id, KnowledgeBase.name)
            .join(KnowledgeBase, KnowledgeBase.id == KnowledgeBaseVideo.kb_id)
            .where(
                KnowledgeBaseVideo.owner_id == owner_id,
                KnowledgeBase.owner_id == owner_id,
                KnowledgeBaseVideo.video_id.in_(video_ids),
            )
            .order_by(KnowledgeBase.created_at.asc())
        ).all()
        for video_id, name in rows:
            kb_names.setdefault(video_id, []).append(name)
    items = []
    for video in videos:
        item = video_list_item(db, video)
        item["kb_names"] = kb_names.get(video.id, [])
        items.append(item)
    return {"items": items,
        "total": total, "limit": limit, "offset": offset, "counts": counts}


def overview(db: Session, owner_id: str) -> dict[str, int]:
    count = lambda model: int(db.scalar(select(func.count()).select_from(model).where(model.owner_id == owner_id)) or 0)
    parsed = int(db.scalar(select(func.count()).select_from(Video).where(
        Video.owner_id == owner_id, Video.archived_at.is_(None), catalog_conditions(owner_id)["done"]
    )) or 0)
    latest = select(SubtitleTrack.id).where(SubtitleTrack.owner_id == owner_id,
        SubtitleTrack.video_id == Video.id).order_by(SubtitleTrack.created_at.desc(), SubtitleTrack.id.desc()).limit(1).correlate(Video).scalar_subquery()
    tracks = select(latest).select_from(Video).where(
        Video.owner_id == owner_id, Video.archived_at.is_(None)
    )
    segments = int(db.scalar(select(func.count()).select_from(TranscriptSegment).where(
        TranscriptSegment.owner_id == owner_id, TranscriptSegment.track_id.in_(tracks)
    )) or 0)
    videos = int(db.scalar(select(func.count()).select_from(Video).where(
        Video.owner_id == owner_id, Video.archived_at.is_(None)
    )) or 0)
    return {"videos": videos, "parsed": parsed, "segments": segments,
        "kbs": int(db.scalar(select(func.count()).select_from(KnowledgeBase).where(
            KnowledgeBase.owner_id == owner_id, KnowledgeBase.archived_at.is_(None))) or 0),
        "threads": count(QaThread), "watchlist": count(WatchlistItem)}
