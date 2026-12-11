"""字幕检索：顶栏搜索只读已落库字幕，按 owner 隔离。"""

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session
from ..api.responses import envelope
from ..models import SubtitleTrack, TranscriptSegment, Video

router = APIRouter(tags=["search"])

MAX_QUERY_LENGTH = 200
MAX_LIMIT = 50


def escape_like(value: str) -> str:
    """把 LIKE 通配符转义成普通字符，避免 %/_ 扫全库。"""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@router.get("/search")
def search_transcripts(
    request: Request,
    q: str = "",
    limit: int = 20,
    offset: int = 0,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    query = q.strip()[:MAX_QUERY_LENGTH]
    limit = max(1, min(limit, MAX_LIMIT))
    offset = max(0, offset)
    if not query:
        return envelope(
            {"items": [], "total": 0, "query": "", "limit": limit}, request
        )

    owner_id = context.user.id
    # 同一视频可能有多条字幕轨道；只搜最近一条，避免同一句重复出现。
    latest_track_id = (
        select(SubtitleTrack.id)
        .where(
            SubtitleTrack.video_id == Video.id,
            SubtitleTrack.owner_id == owner_id,
        )
        .order_by(SubtitleTrack.created_at.desc(), SubtitleTrack.id.desc())
        .limit(1)
        .correlate(Video)
        .scalar_subquery()
    )
    conditions = (
        TranscriptSegment.owner_id == owner_id,
        Video.owner_id == owner_id,
        TranscriptSegment.track_id == latest_track_id,
        TranscriptSegment.normalized_text.like(
            f"%{escape_like(query)}%", escape="\\"
        ),
    )
    base = (
        select(TranscriptSegment, Video)
        .join(SubtitleTrack, SubtitleTrack.id == TranscriptSegment.track_id)
        .join(Video, Video.id == SubtitleTrack.video_id)
        .where(*conditions)
    )
    total = int(db.scalar(select(func.count()).select_from(base.subquery())) or 0)
    rows = db.execute(
        base.order_by(Video.created_at.desc(), TranscriptSegment.segment_index.asc())
        .limit(limit).offset(offset)
    ).all()
    items = [
        {
            "segment_id": segment.id,
            "video_id": video.id,
            "video_title": video.title,
            "part_number": video.part_number,
            "start_seconds": segment.start_seconds,
            "end_seconds": segment.end_seconds,
            "text": segment.normalized_text,
        }
        for segment, video in rows
    ]
    return envelope(
        {"items": items, "total": total, "query": query, "limit": limit}, request
    )
