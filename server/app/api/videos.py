"""视频与字幕轨道/片段 API。"""

import json
import math
from datetime import timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope, json_response
from ..core.errors import ApiError
from ..db import get_owned_one, get_owned_or_404, owned_stmt
from ..models import (
    AnalysisJob,
    KnowledgeBase,
    KnowledgeBaseVideo,
    QaThread,
    SubtitleTrack,
    TranscriptSegment,
    Video,
)
from ..models.entities import utcnow

from ..services.analysis_service import video_list_item
from ..services.auth import add_audit
from ..services.video_catalog import page_videos, overview

router = APIRouter(tags=["videos"])

BV_PATTERN = r"^BV[0-9A-Za-z]{10}$"
HASH_PATTERN = r"^[0-9a-f]{64}$"
PLACEHOLDER_TITLE_SUFFIX = "（待打开视频获取标题）"


def placeholder_video_title(bvid: str, part_number: int) -> str:
    return f"{bvid} · 第 {part_number} P{PLACEHOLDER_TITLE_SUFFIX}"


def is_placeholder_title(title: str) -> bool:
    """链接导入生成的待补全标题才允许被真实页面标题替换。"""
    return title.endswith(PLACEHOLDER_TITLE_SUFFIX)


class VideoCreate(BaseModel):
    platform: Literal["bilibili"] = "bilibili"
    platform_video_id: str = Field(pattern=BV_PATTERN)
    part_key: str = Field(min_length=1, max_length=32)
    part_number: int | None = Field(default=None, ge=1)
    cid: str | None = Field(default=None, max_length=64)
    title: str = Field(min_length=1, max_length=500)
    uploader_name: str | None = Field(default=None, max_length=200)
    original_url: str = Field(min_length=1, max_length=2000)


class VideoImportRequest(BaseModel):
    """批量导入收藏夹：只建视频档案与知识库归属，不抓字幕。"""

    kb_id: str = Field(min_length=1, max_length=36)
    videos: list[VideoCreate] = Field(min_length=1, max_length=50)


class VideoPatch(BaseModel):
    """视频库列表操作：归档只隐藏，恢复不动内容。"""

    model_config = ConfigDict(extra="forbid")

    archived: bool


class SegmentIn(BaseModel):
    segment_index: int = Field(ge=0)
    source_block_index: int = Field(ge=0)
    start_seconds: float
    end_seconds: float
    raw_text: str = Field(min_length=1, max_length=20000)
    normalized_text: str = Field(min_length=1, max_length=20000)


class TranscriptCreate(BaseModel):
    source_type: Literal["uploaded_srt", "uploaded_vtt", "page_visible"]
    track_hash: str = Field(pattern=HASH_PATTERN)
    file_name: str = Field(min_length=1, max_length=255)
    pipeline_version: str = Field(default="local-v1", min_length=1, max_length=64)
    quality: dict[str, Any] = Field(default_factory=dict)
    segments: list[SegmentIn]

    @field_validator("segments")
    @classmethod
    def not_empty(cls, value: list[SegmentIn]) -> list[SegmentIn]:
        if not value:
            raise ValueError("segments 不能为空")
        return value


def iso_utc(value):  # type: ignore[no-untyped-def]
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def video_out(video: Video) -> dict:
    return {
        "video_id": video.id,
        "video_key": video.video_key,
        "platform": video.platform,
        "platform_video_id": video.bvid,
        "part_key": video.part_key,
        "part_number": video.part_number,
        "cid": video.cid,
        "title": video.title,
        "uploader_name": video.uploader_name,
        "original_url": video.original_url,
        "archived_at": iso_utc(video.archived_at),
        "created_at": iso_utc(video.created_at),
    }


def track_out(track: SubtitleTrack) -> dict:
    try:
        quality = json.loads(track.quality_json or "{}")
    except json.JSONDecodeError:
        quality = {}
    return {
        "track_id": track.id,
        "video_id": track.video_id,
        "source_type": track.source_type,
        "track_hash": track.track_hash,
        "file_name": track.file_name,
        "segment_count": track.segment_count,
        "quality": quality,
        "pipeline_version": track.pipeline_version,
        "created_at": iso_utc(track.created_at),
    }


def segment_out(segment: TranscriptSegment) -> dict:
    return {
        "segment_id": segment.id,
        "track_id": segment.track_id,
        "segment_index": segment.segment_index,
        "source_block_index": segment.source_block_index,
        "start_seconds": segment.start_seconds,
        "end_seconds": segment.end_seconds,
        "raw_text": segment.raw_text,
        "normalized_text": segment.normalized_text,
    }


def validate_segments(segments: list[SegmentIn], max_segments: int) -> None:
    if len(segments) > max_segments:
        raise ApiError(
            413,
            "TRANSCRIPT_TOO_LARGE",
            f"片段数超过 {max_segments} 上限。",
        )
    indices = sorted(segment.segment_index for segment in segments)
    if indices != list(range(len(segments))):
        raise ApiError(
            422,
            "SUBTITLE_INVALID",
            "片段序号必须从 0 开始连续且不重复。",
        )
    for segment in segments:
        if not math.isfinite(segment.start_seconds) or not math.isfinite(segment.end_seconds):
            raise ApiError(422, "SUBTITLE_INVALID", "片段起止时间必须是有限数字。")
        if segment.start_seconds < 0:
            raise ApiError(422, "SUBTITLE_INVALID", "片段开始时间不能为负。")
        if segment.end_seconds <= segment.start_seconds:
            raise ApiError(422, "SUBTITLE_INVALID", "片段结束时间必须晚于开始时间。")
        if not segment.raw_text.strip() or not segment.normalized_text.strip():
            raise ApiError(422, "SUBTITLE_INVALID", "片段正文不能为空。")


def get_owned_video(db: Session, owner_id: str, video_id: str) -> Video:
    return get_owned_or_404(db, Video, owner_id, video_id, message="视频不存在。")


def upsert_video(db: Session, owner_id: str, payload: VideoCreate) -> tuple[Video, bool]:
    """按 video_key 建视频或补全字段；已有真实标题不被重复导入覆盖。"""
    video_key = f"{payload.platform}:{payload.platform_video_id}:{payload.part_key}"
    existing = get_owned_one(db, Video, owner_id, Video.video_key == video_key)
    if existing:
        if is_placeholder_title(existing.title) and payload.title != existing.title:
            existing.title = payload.title
        for field, value in (
            ("uploader_name", payload.uploader_name),
            ("original_url", payload.original_url),
            ("cid", payload.cid),
            ("part_number", payload.part_number),
        ):
            if value is not None and getattr(existing, field) != value:
                setattr(existing, field, value)
        return existing, False

    video = Video(
        owner_id=owner_id,
        platform=payload.platform,
        bvid=payload.platform_video_id,
        part_key=payload.part_key,
        part_number=payload.part_number,
        cid=payload.cid,
        video_key=video_key,
        title=payload.title,
        uploader_name=payload.uploader_name,
        original_url=payload.original_url,
    )
    db.add(video)
    db.flush()
    return video, True


@router.post("/videos")
def create_video(
    payload: VideoCreate,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    video, is_new = upsert_video(db, context.user.id, payload)
    if is_new:
        add_audit(
            db,
            context.user.id,
            "video.created",
            "video",
            video.id,
            {"video_key": video.video_key},
        )
    db.commit()
    return json_response(
        {"video": video_out(video), "is_new": is_new},
        request,
        status_code=201 if is_new else 200,
    )


@router.post("/videos/imports")
def import_videos(
    payload: VideoImportRequest,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = get_owned_or_404(
        db, KnowledgeBase, context.user.id, payload.kb_id, message="知识库不存在。"
    )

    results: list[dict[str, Any]] = []
    created_count = 0
    added_count = 0
    seen: set[str] = set()
    for spec in payload.videos:
        video, is_new = upsert_video(db, context.user.id, spec)
        if is_new:
            created_count += 1
        added_here = False
        if video.id not in seen:
            seen.add(video.id)
            member = db.scalar(
                select(KnowledgeBaseVideo).where(
                    KnowledgeBaseVideo.kb_id == kb.id,
                    KnowledgeBaseVideo.video_id == video.id,
                )
            )
            if member is None:
                db.add(
                    KnowledgeBaseVideo(
                        owner_id=context.user.id,
                        kb_id=kb.id,
                        video_id=video.id,
                    )
                )
                db.flush()
                added_here = True
                added_count += 1
        results.append(
            {
                "video_id": video.id,
                "video_key": video.video_key,
                "title": video.title,
                "is_new": is_new,
                "added_to_kb": added_here,
            }
        )

    add_audit(
        db,
        context.user.id,
        "videos.imported",
        "knowledge_base",
        kb.id,
        {
            "requested": len(payload.videos),
            "created": created_count,
            "added": added_count,
        },
    )
    db.commit()
    return json_response(
        {
            "items": results,
            "requested": len(payload.videos),
            "created_count": created_count,
            "added_count": added_count,
        },
        request,
        status_code=200,
    )


@router.get("/videos")
def list_videos(
    request: Request,
    limit: int = 20,
    offset: int = 0,
    q: str = "",
    status: str = "",
    filter: str = "all",
    sort: str = "created",
    kb_id: str = "",
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    limit = max(1, min(limit, 100))
    offset = max(0, offset)

    return envelope(page_videos(db, context.user.id, limit=limit, offset=offset,
        q=q, status=status, filter_name=filter, sort_name=sort,
        kb_id=kb_id or None), request)


@router.get("/library/overview")
def get_overview(request: Request, context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session)):
    return envelope(overview(db, context.user.id), request)


@router.get("/videos/{video_id}")
def get_video(
    video_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    video = get_owned_video(db, context.user.id, video_id)
    return envelope({**video_out(video), "state": video_list_item(db, video)}, request)


@router.patch("/videos/{video_id}")
def patch_video(
    video_id: str,
    payload: VideoPatch,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
) -> dict:
    video = get_owned_video(db, context.user.id, video_id)
    was_archived = video.archived_at is not None
    video.archived_at = utcnow() if payload.archived else None
    if was_archived != payload.archived:
        add_audit(
            db,
            context.user.id,
            "video.archived" if payload.archived else "video.restored",
            "video",
            video.id,
            {"video_key": video.video_key, "title": video.title},
        )
    db.commit()
    return envelope({**video_out(video), "state": video_list_item(db, video)}, request)


@router.delete("/videos/{video_id}", status_code=204)
def delete_video(
    video_id: str,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
) -> Response:
    video = get_owned_video(db, context.user.id, video_id)
    active_job = db.scalar(
        select(AnalysisJob.id).where(
            AnalysisJob.owner_id == context.user.id,
            AnalysisJob.video_id == video.id,
            AnalysisJob.status.in_(("queued", "running")),
        ).limit(1)
    )
    if active_job is not None:
        raise ApiError(
            409,
            "VIDEO_BUSY",
            "这个视频还有解析任务在排队或进行中，等任务结束后再删除。",
        )

    # 视频范围的对话随视频一起删除；知识库范围的对话保留为历史，
    # 不因为其中一个视频被删就销毁整条跨视频问答。
    threads = db.scalars(
        select(QaThread).where(
            QaThread.owner_id == context.user.id,
            QaThread.scope_type == "video",
        )
    ).all()
    for thread in threads:
        try:
            scope_ids = json.loads(thread.scope_ids or "[]")
        except json.JSONDecodeError:
            scope_ids = []
        if isinstance(scope_ids, list) and video.id in scope_ids:
            db.delete(thread)

    add_audit(
        db,
        context.user.id,
        "video.deleted",
        "video",
        video.id,
        {"video_key": video.video_key, "title": video.title},
    )
    # 字幕、片段、分析、卡片、证据、任务、知识库归属、待看与进度
    # 都由外键级联清理。
    db.delete(video)
    db.commit()
    return Response(status_code=204)


@router.post("/videos/{video_id}/transcripts")
def create_transcript(
    video_id: str,
    payload: TranscriptCreate,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    video = get_owned_video(db, context.user.id, video_id)
    settings = request.app.state.settings
    validate_segments(payload.segments, settings.max_transcript_segments)

    existing = get_owned_one(
        db,
        SubtitleTrack,
        context.user.id,
        SubtitleTrack.video_id == video.id,
        SubtitleTrack.track_hash == payload.track_hash,
    )
    if existing:
        segments = db.scalars(
            select(TranscriptSegment)
            .where(TranscriptSegment.track_id == existing.id)
            .order_by(TranscriptSegment.segment_index.asc())
        ).all()
        return json_response(
            {
                "track": track_out(existing),
                "segments": [segment_out(segment) for segment in segments],
                "is_new": False,
            },
            request,
            status_code=200,
        )

    track = SubtitleTrack(
        owner_id=context.user.id,
        video_id=video.id,
        source_type=payload.source_type,
        track_hash=payload.track_hash,
        file_name=payload.file_name,
        segment_count=len(payload.segments),
        quality_json=json.dumps(payload.quality, ensure_ascii=False),
        pipeline_version=payload.pipeline_version,
    )
    db.add(track)
    db.flush()

    for segment in sorted(payload.segments, key=lambda item: item.segment_index):
        db.add(
            TranscriptSegment(
                owner_id=context.user.id,
                track_id=track.id,
                segment_index=segment.segment_index,
                source_block_index=segment.source_block_index,
                start_seconds=segment.start_seconds,
                end_seconds=segment.end_seconds,
                raw_text=segment.raw_text,
                normalized_text=segment.normalized_text,
            )
        )
    add_audit(
        db,
        context.user.id,
        "transcript.created",
        "subtitle_track",
        track.id,
        {"video_id": video.id, "segment_count": len(payload.segments)},
    )
    db.commit()

    segments = db.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.track_id == track.id)
        .order_by(TranscriptSegment.segment_index.asc())
    ).all()
    return json_response(
        {
            "track": track_out(track),
            "segments": [segment_out(segment) for segment in segments],
            "is_new": True,
        },
        request,
        status_code=201,
    )


@router.get("/videos/{video_id}/transcripts")
def list_transcripts(
    video_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    video = get_owned_video(db, context.user.id, video_id)
    tracks = db.scalars(
        owned_stmt(
            SubtitleTrack, context.user.id, SubtitleTrack.video_id == video.id
        ).order_by(SubtitleTrack.created_at.desc())
    ).all()
    return envelope([track_out(track) for track in tracks], request)


@router.get("/transcripts/{track_id}/segments")
def list_segments(
    track_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    track = get_owned_or_404(
        db, SubtitleTrack, context.user.id, track_id, message="字幕轨道不存在。"
    )
    segments = db.scalars(
        select(TranscriptSegment)
        .where(TranscriptSegment.track_id == track.id)
        .order_by(TranscriptSegment.segment_index.asc())
    ).all()
    return {
        "data": [segment_out(segment) for segment in segments],
        "meta": {"total": len(segments)},
        "request_id": request.state.request_id,
    }
