"""分析任务、任务状态与学习结果 API。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope, json_response
from ..core.errors import ApiError, not_found
from ..db import get_owned_one, get_owned_or_404
from ..models import Analysis, AnalysisJob, SubtitleTrack, Video, utcnow
from ..services.analysis_service import (
    PIPELINE_VERSION,
    job_out,
    learning_out,
)
from ..services.analysis_submission import (
    active_video_job,
    lock_video_submission,
    validate_reused_job,
)
from ..services.auth import add_audit
from ..services.user_llm import (
    LlmConfigError,
    config_is_ready,
    resolve_llm_config,
)
from .videos import get_owned_video

router = APIRouter(tags=["analyses"])


class AnalysisCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subtitle_track_id: str | None = Field(default=None, max_length=36)
    # 知识库范围在 Task D 接入；本轮按契约接收但暂不落库。
    target_kb_id: str | None = Field(default=None, max_length=36)
    idempotency_key: str = Field(min_length=1, max_length=120)
    client_page_key: str | None = Field(default=None, max_length=120)


def _llm_readiness(db: Session, settings, owner_id: str) -> tuple[bool, str, str]:  # type: ignore[no-untyped-def]
    if settings.llm_provider.strip().lower() == "fake":
        return True, "", ""
    try:
        config = resolve_llm_config(db, settings, owner_id)
    except LlmConfigError as exc:
        return False, exc.code, exc.detail
    if config_is_ready(config):
        return True, "", ""
    return (
        False,
        "LLM_NOT_CONFIGURED",
        "未配置模型密钥，请到 Web「设置 → 模型」填写，或在 server/.env 设置 DEEPSEEK_API_KEY",
    )


def _creation_payload(db: Session, job: AnalysisJob) -> dict:
    analysis = db.scalar(select(Analysis).where(Analysis.job_id == job.id))
    return {
        "job_id": job.id,
        "analysis_id": analysis.id if analysis else None,
        "status": "processing" if job.status == "running" else job.status,
        "poll_after_ms": 1500,
    }


def _resolve_track(
    db: Session, owner_id: str, video: Video, track_id: str | None
) -> SubtitleTrack | None:
    if track_id:
        return db.scalar(
            select(SubtitleTrack).where(
                SubtitleTrack.id == track_id,
                SubtitleTrack.video_id == video.id,
                SubtitleTrack.owner_id == owner_id,
            )
        )
    return db.scalar(
        select(SubtitleTrack)
        .where(
            SubtitleTrack.video_id == video.id,
            SubtitleTrack.owner_id == owner_id,
        )
        .order_by(SubtitleTrack.created_at.desc())
        .limit(1)
    )


@router.post("/videos/{video_id}/analyses")
def create_analysis(
    video_id: str,
    payload: AnalysisCreate,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    video = get_owned_video(db, context.user.id, video_id)

    if payload.client_page_key and payload.client_page_key != video.video_key:
        raise ApiError(
            409,
            "VIDEO_CONTEXT_MISMATCH",
            "当前页面已经切换到其他分 P，请重新识别后再操作。",
            {
                "expected_video_key": video.video_key,
                "client_page_key": payload.client_page_key,
            },
        )

    lock_video_submission(db, context.user.id, video.id)
    existing = get_owned_one(
        db, AnalysisJob, context.user.id,
        AnalysisJob.idempotency_key == payload.idempotency_key,
    )
    if existing is not None:
        validate_reused_job(existing, video.id, payload.subtitle_track_id)
        db.commit()
        return json_response(_creation_payload(db, existing), request, status_code=200)

    track = _resolve_track(db, context.user.id, video, payload.subtitle_track_id)
    if track is None:
        raise ApiError(
            422,
            "SUBTITLE_NOT_FOUND",
            "该视频还没有可用字幕，请先上传 SRT/VTT 或保存页面字幕。",
        )

    active = active_video_job(db, context.user.id, video.id)
    if active is not None:
        if active.subtitle_track_id != track.id:
            raise ApiError(409, "ANALYSIS_IN_PROGRESS",
                "这个视频仍有整理任务在进行，完成后再整理新字幕。")
        db.commit()
        return json_response(_creation_payload(db, active), request, status_code=200)

    settings = request.app.state.settings
    job = AnalysisJob(
        owner_id=context.user.id,
        video_id=video.id,
        subtitle_track_id=track.id,
        job_type="video_analysis",
        status="queued",
        attempts=0,
        max_attempts=2,
        idempotency_key=payload.idempotency_key,
        pipeline_version=PIPELINE_VERSION,
    )
    ready, error_code, error_message = _llm_readiness(db, settings, context.user.id)
    if not ready:
        job.status = "failed"
        job.error_code = error_code
        job.error_message = error_message
        job.finished_at = utcnow()

    db.add(job)
    try:
        db.flush()
        add_audit(
            db,
            context.user.id,
            "analysis.job_created",
            "analysis_job",
            job.id,
            {
                "video_id": video.id,
                "track_id": track.id,
                "status": job.status,
            },
        )
        db.commit()
    except IntegrityError:
        # 并发提交同一幂等键：返回先创建的任务。
        db.rollback()
        existing = get_owned_one(
            db, AnalysisJob, context.user.id,
            AnalysisJob.idempotency_key == payload.idempotency_key,
        )
        if existing is None:
            raise
        validate_reused_job(existing, video_id, payload.subtitle_track_id)
        return json_response(
            _creation_payload(db, existing), request, status_code=200
        )

    return json_response(_creation_payload(db, job), request, status_code=202)


@router.get("/jobs/{job_id}")
def get_job(
    job_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    job = get_owned_or_404(
        db, AnalysisJob, context.user.id, job_id, message="任务不存在。"
    )
    return envelope(job_out(db, job), request)


@router.post("/jobs/{job_id}/retry")
def retry_job(
    job_id: str,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    job = get_owned_or_404(
        db, AnalysisJob, context.user.id, job_id, message="任务不存在。"
    )
    lock_video_submission(db, context.user.id, job.video_id)
    # 等待短事务期间，另一个窗口可能已经完成重试；重新读取状态。
    db.refresh(job)
    if job.status != "failed" or job.attempts >= job.max_attempts:
        raise ApiError(409, "JOB_NOT_RETRYABLE", "该任务当前不可重试。")

    if active_video_job(db, context.user.id, job.video_id) is not None:
        raise ApiError(409, "ANALYSIS_IN_PROGRESS",
            "这个视频已有整理任务在进行，完成后再重试。")

    job.status = "queued"
    job.stage = None
    job.progress = None
    job.error_code = None
    job.error_message = None
    job.started_at = None
    job.finished_at = None
    job.next_attempt_at = None
    add_audit(
        db,
        context.user.id,
        "analysis.retried",
        "analysis_job",
        job.id,
        {"attempts": job.attempts, "max_attempts": job.max_attempts},
    )
    db.commit()
    return json_response(job_out(db, job), request)


@router.get("/videos/{video_id}/learning")
def get_learning(
    video_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    video = get_owned_video(db, context.user.id, video_id)
    return envelope(learning_out(db, video), request)
