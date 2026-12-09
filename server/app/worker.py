"""分析任务 Worker（首版单实例）。

启动：uv run --project server python -m app.worker
"""

from __future__ import annotations

import logging
import signal
import time

from sqlalchemy import or_, select, update

from .core.config import Settings
from .db import create_db_engine, create_session_factory
from .models import AnalysisJob, utcnow
from .services.analysis_service import run_job

logger = logging.getLogger("knowflow.worker")

_stop_requested = False


def _handle_sigint(signum, frame):  # type: ignore[no-untyped-def]
    global _stop_requested
    _stop_requested = True
    logger.info("收到 SIGINT，当前任务完成后退出。")


def claim_job(session_factory) -> str | None:  # type: ignore[no-untyped-def]
    """原子抢占一个到期 queued 任务；没有则返回 None。"""
    now = utcnow()
    with session_factory() as db:
        candidate = db.scalar(
            select(AnalysisJob.id)
            .where(
                AnalysisJob.status == "queued",
                or_(
                    AnalysisJob.next_attempt_at.is_(None),
                    AnalysisJob.next_attempt_at <= now,
                ),
            )
            .order_by(AnalysisJob.created_at.asc())
            .limit(1)
        )
        if candidate is None:
            return None
        result = db.execute(
            update(AnalysisJob)
            .where(AnalysisJob.id == candidate, AnalysisJob.status == "queued")
            .values(
                status="running",
                started_at=now,
                attempts=AnalysisJob.attempts + 1,
                next_attempt_at=None,
            )
        )
        db.commit()
        if result.rowcount != 1:
            return None
        return candidate


def recover_interrupted_jobs(session_factory) -> int:  # type: ignore[no-untyped-def]
    """Worker 启动时接管上次进程遗留的 running 任务。"""
    recovered = 0
    with session_factory() as db:
        jobs = list(
            db.scalars(select(AnalysisJob).where(AnalysisJob.status == "running")).all()
        )
        for job in jobs:
            job.stage = None
            job.progress = None
            job.started_at = None
            job.next_attempt_at = None
            if job.attempts < job.max_attempts:
                job.status = "queued"
                job.error_code = None
                job.error_message = None
                job.finished_at = None
            else:
                job.status = "failed"
                job.error_code = "WORKER_INTERRUPTED"
                job.error_message = "分析进程中断且已达到最大尝试次数，请重新提交分析。"
                job.finished_at = utcnow()
            recovered += 1
        if jobs:
            db.commit()
    if recovered:
        logger.warning("recovered interrupted jobs count=%s", recovered)
    return recovered


def run_pending(session_factory, settings: Settings) -> str | None:
    """抢占并执行一个任务；供 Worker 循环与测试复用。"""
    job_id = claim_job(session_factory)
    if job_id is None:
        return None
    logger.info("job claimed job_id=%s", job_id)
    run_job(session_factory, settings, job_id)
    return job_id


def run_forever(settings: Settings) -> None:
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    engine = create_db_engine(settings.resolved_database_url)
    session_factory = create_session_factory(engine)
    recover_interrupted_jobs(session_factory)
    logger.info("worker started, exit with Ctrl+C")
    try:
        while not _stop_requested:
            job_id = run_pending(session_factory, settings)
            if job_id is None and not _stop_requested:
                time.sleep(1)
    finally:
        engine.dispose()
        logger.info("worker stopped")


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)-5s [%(name)s] %(message)s",
    )
    signal.signal(signal.SIGINT, _handle_sigint)
    run_forever(Settings())


if __name__ == "__main__":
    main()
