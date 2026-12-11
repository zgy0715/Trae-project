"""分析任务 Worker（首版单实例）。

启动：uv run --project server python -m app.worker
"""

from __future__ import annotations

import logging
import os
import signal
import socket
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import or_, select, text, update
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError

from .core.config import Settings
from .db import create_db_engine, create_session_factory
from .models import AnalysisJob, utcnow
from .services.analysis_service import run_job
from .services.worker_health import clear_worker_heartbeat, record_worker_heartbeat

logger = logging.getLogger("knowflow.worker")

ALEMBIC_INI = Path(__file__).resolve().parents[1] / "alembic.ini"
UPGRADE_COMMAND = "uv run --project server alembic upgrade head"
HEARTBEAT_INTERVAL_SECONDS = 5.0

_stop_requested = False


@dataclass(frozen=True)
class SchemaCheck:
    """Worker 启动自检结果。"""

    state: str  # ok | outdated | unversioned | empty
    current: str | None
    head: str | None

    def message(self) -> str:
        if self.state == "unversioned":
            return (
                "数据库没有 alembic_version 记录，无法做版本自检；"
                "若是手工建库，请改用 alembic upgrade head。"
            )
        if self.state == "empty":
            return (
                "数据库还没有初始化（缺少 alembic_version 与业务表），"
                "Worker 拒绝领取任务。\n"
                f"  修复方式：{UPGRADE_COMMAND}"
            )
        return (
            "数据库结构与代码版本不一致，Worker 拒绝领取任务。\n"
            f"  数据库版本：{self.current or '未记录'}\n"
            f"  代码版本：{self.head or '未知'}\n"
            f"  修复方式：{UPGRADE_COMMAND}"
        )


def head_revision() -> str | None:
    """读取迁移脚本目录里的 head 版本。"""
    config = Config(str(ALEMBIC_INI))
    return ScriptDirectory.from_config(config).get_current_head()


def _is_missing_object(exc: SQLAlchemyError) -> bool:
    reason = str(getattr(exc, "orig", exc)).lower()
    return "no such table" in reason or "does not exist" in reason


def _has_table(engine: Engine, name: str) -> bool:
    try:
        with engine.connect() as connection:
            connection.execute(text(f"SELECT 1 FROM {name} LIMIT 1"))
    except SQLAlchemyError:
        return False
    return True


def read_db_revision(engine: Engine) -> tuple[str | None, str]:
    """返回 (当前版本, 状态)；状态为 versioned | unversioned | empty。"""
    try:
        with engine.connect() as connection:
            row = connection.execute(
                text("SELECT version_num FROM alembic_version")
            ).first()
    except SQLAlchemyError as exc:
        if not _is_missing_object(exc):
            raise
        # 没有版本表：区分“手工/测试建库”和“完全没初始化”。
        state = "unversioned" if _has_table(engine, "analysis_jobs") else "empty"
        return None, state
    return (str(row[0]) if row else None), "versioned"


def check_schema(engine: Engine) -> SchemaCheck:
    """比对数据库 alembic_version 与代码 head。"""
    head = head_revision()
    current, state = read_db_revision(engine)
    if state != "versioned":
        return SchemaCheck(state, None, head)
    if current is None or current != head:
        return SchemaCheck("outdated", current, head)
    return SchemaCheck("ok", current, head)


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


class HeartbeatThread(threading.Thread):
    """独立线程写心跳：任务本身可能跑几分钟到几十分钟，不能夹在任务循环里。"""

    def __init__(self, session_factory, worker_id: str, started_at) -> None:  # type: ignore[no-untyped-def]
        super().__init__(name="worker-heartbeat", daemon=True)
        self._session_factory = session_factory
        self._worker_id = worker_id
        self._started_at = started_at
        self._stop_event = threading.Event()

    def run(self) -> None:
        while not self._stop_event.wait(HEARTBEAT_INTERVAL_SECONDS):
            try:
                with self._session_factory() as db:
                    record_worker_heartbeat(
                        db, self._worker_id, os.getpid(), self._started_at
                    )
            except SQLAlchemyError:
                # 任务正在写库时可能短暂拿不到锁，下个周期重试即可。
                logger.warning("worker heartbeat failed", exc_info=True)

    def stop(self) -> None:
        self._stop_event.set()
        self.join(timeout=HEARTBEAT_INTERVAL_SECONDS)


def run_forever(settings: Settings) -> None:
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    engine = create_db_engine(settings.resolved_database_url)
    status = check_schema(engine)
    if status.state in {"outdated", "empty"}:
        # 结构落后时领取任务只会以 “no such column” 失败，先停在启动自检。
        for line in status.message().splitlines():
            logger.error("%s", line)
        engine.dispose()
        raise SystemExit(2)
    if status.state == "unversioned":
        logger.warning("%s", status.message())

    session_factory = create_session_factory(engine)
    recover_interrupted_jobs(session_factory)
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    started_at = utcnow()
    with session_factory() as db:
        record_worker_heartbeat(db, worker_id, os.getpid(), started_at)
    heartbeat = HeartbeatThread(session_factory, worker_id, started_at)
    heartbeat.start()
    logger.info("worker started, worker_id=%s, exit with Ctrl+C", worker_id)
    try:
        while not _stop_requested:
            job_id = run_pending(session_factory, settings)
            if job_id is None and not _stop_requested:
                time.sleep(1)
    finally:
        heartbeat.stop()
        try:
            with session_factory() as db:
                clear_worker_heartbeat(db, worker_id)
        except SQLAlchemyError:
            logger.warning("failed to clear worker heartbeat", exc_info=True)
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
