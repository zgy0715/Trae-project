"""继续看 API：播放进度上报、单视频进度与首页列表。"""

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..core.errors import not_found
from ..models import Video, VideoProgress
from ..services.progress import continue_items, progress_out, save_progress

router = APIRouter(tags=["progress"])


class ProgressUpdate(BaseModel):
    position_seconds: float = Field(ge=0)
    duration_seconds: float | None = Field(default=None, gt=0)
    source: Literal["extension", "web"] = "web"


def get_owned_video(db: Session, owner_id: str, video_id: str) -> Video:
    video = db.scalar(
        select(Video).where(Video.id == video_id, Video.owner_id == owner_id)
    )
    if video is None:
        raise not_found("视频不存在。")
    return video


@router.put("/videos/{video_id}/progress")
def update_progress(
    video_id: str,
    payload: ProgressUpdate,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    video = get_owned_video(db, context.user.id, video_id)
    progress = save_progress(
        db,
        owner_id=context.user.id,
        video=video,
        position_seconds=payload.position_seconds,
        duration_seconds=payload.duration_seconds,
        source=payload.source,
    )
    return envelope(progress_out(progress), request)


@router.get("/videos/{video_id}/progress")
def read_progress(
    video_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
):
    video = get_owned_video(db, context.user.id, video_id)
    progress = db.scalar(
        select(VideoProgress).where(
            VideoProgress.owner_id == context.user.id,
            VideoProgress.video_id == video.id,
        )
    )
    return envelope(progress_out(progress) if progress else None, request)


@router.get("/continue")
def list_continue(
    request: Request,
    limit: int = 5,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    limit = max(1, min(limit, 20))
    items = continue_items(db, owner_id=context.user.id, limit=limit)
    return envelope({"items": items, "total": len(items)}, request)