"""整理任务提交与重试共用的短事务边界。"""

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..core.errors import ApiError, not_found
from ..models import AnalysisJob, Video


def lock_video_submission(db: Session, owner_id: str, video_id: str) -> None:
    """先取得 SQLite 写事务，再检查任务；只覆盖排队，不覆盖模型等待。"""
    # SQLite 不支持 SELECT FOR UPDATE；不改变视频内容的 UPDATE 让后续
    # 检查与提交不可被另一写者插入。提交、回滚或关闭会话时释放。
    result = db.execute(update(Video).where(
        Video.id == video_id, Video.owner_id == owner_id,
    ).values(title=Video.title).execution_options(synchronize_session=False))
    if result.rowcount != 1:
        raise not_found("视频不存在。")


def active_video_job(db: Session, owner_id: str, video_id: str) -> AnalysisJob | None:
    return db.scalar(select(AnalysisJob).where(
        AnalysisJob.owner_id == owner_id,
        AnalysisJob.video_id == video_id,
        AnalysisJob.status.in_(("queued", "running")),
    ).order_by(AnalysisJob.created_at.desc()).limit(1))


def validate_reused_job(job: AnalysisJob, video_id: str, track_id: str | None) -> None:
    if job.video_id != video_id or (track_id and job.subtitle_track_id != track_id):
        raise ApiError(409, "IDEMPOTENCY_CONFLICT", "相同幂等键对应了不同的请求内容。")
