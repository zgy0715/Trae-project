"""待看清单 API：加、移除与列表。"""

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..db import get_owned_one, get_owned_or_404
from ..models import Video, WatchlistItem
from ..services.analysis_service import iso_utc, video_list_item
from ..services.auth import add_audit

router = APIRouter(tags=["watchlist"])


@router.put("/videos/{video_id}/watchlist")
def add_to_watchlist(
    video_id: str,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    video = get_owned_or_404(
        db, Video, context.user.id, video_id, message="视频不存在。"
    )
    item = get_owned_one(
        db, WatchlistItem, context.user.id, WatchlistItem.video_id == video.id
    )
    if item is None:
        item = WatchlistItem(owner_id=context.user.id, video_id=video.id)
        db.add(item)
        try:
            add_audit(db, context.user.id, "watchlist.added", "video", video.id, {})
            db.commit()
        except IntegrityError:
            # 两个页面同时加入：唯一约束冲突后读回已有记录。
            db.rollback()
            item = get_owned_one(
                db, WatchlistItem, context.user.id, WatchlistItem.video_id == video.id
            )
            if item is None:
                raise
    db.refresh(item)
    return envelope(
        {
            "video_id": video.id,
            "watching": True,
            "added_at": iso_utc(item.added_at),
        },
        request,
    )


@router.delete("/videos/{video_id}/watchlist")
def remove_from_watchlist(
    video_id: str,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    video = get_owned_or_404(
        db, Video, context.user.id, video_id, message="视频不存在。"
    )
    item = get_owned_one(
        db, WatchlistItem, context.user.id, WatchlistItem.video_id == video.id
    )
    removed = item is not None
    if item is not None:
        db.delete(item)
        add_audit(db, context.user.id, "watchlist.removed", "video", video.id, {})
        db.commit()
    return envelope(
        {"video_id": video.id, "watching": False, "removed": removed}, request
    )


@router.get("/watchlist")
def list_watchlist(
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    rows = db.execute(
        select(WatchlistItem, Video)
        .join(Video, Video.id == WatchlistItem.video_id)
        .where(
            WatchlistItem.owner_id == context.user.id,
            Video.owner_id == context.user.id,
        )
        .order_by(WatchlistItem.added_at.desc())
    ).all()
    items = [
        {**video_list_item(db, video), "added_at": iso_utc(item.added_at)}
        for item, video in rows
    ]
    return envelope({"items": items, "total": len(items)}, request)