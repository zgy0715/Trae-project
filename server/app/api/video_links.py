"""BV/链接的无网络预览和幂等建档。"""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .deps import AuthContext, get_db_session, require_csrf
from .responses import envelope
from ..models import Video
from ..services.auth import add_audit
from ..services.knowledge import get_owned_kb
from ..services.video_links import preview_links, save_links

router = APIRouter(tags=["videos"])


class LinksInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=20_000)
    kb_id: str | None = Field(default=None, max_length=36)


@router.post("/videos/link-imports/preview")
def preview(
    payload: LinksInput, request: Request, context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    if payload.kb_id:
        get_owned_kb(db, context.user.id, payload.kb_id)
    items = preview_links(payload.text)
    keys = [item["video_key"] for item in items if item.get("video_key")]
    existing = set()
    if keys:
        existing = set(
            db.scalars(
                select(Video.video_key).where(
                    Video.owner_id == context.user.id, Video.video_key.in_(keys)
                )
            ).all()
        )
    return envelope({"items": preview_links(payload.text, existing)}, request)


@router.post("/videos/link-imports")
def save(
    payload: LinksInput, request: Request, context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = get_owned_kb(db, context.user.id, payload.kb_id) if payload.kb_id else None
    data = save_links(db, context.user.id, preview_links(payload.text), kb)
    add_audit(db, context.user.id, "videos.links_imported", "knowledge_base" if kb else "video",
        kb.id if kb else None, {"created": data["created_count"], "added": data["added_count"]})
    db.commit()
    return envelope(data, request)
