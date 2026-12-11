"""Worker 在线状态与排队诊断。

API 与 Worker 配成不同 DATABASE_URL 时，任务会一直停在 queued 且 attempts=0。
心跳写在各自连接的库里：API 读不到新鲜心跳，就能明确提示「没有 Worker 在
当前数据库领取任务」，而不是让用户对着进度条空等。
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import delete, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..models import WorkerHeartbeat, utcnow

# 心跳间隔 5 秒；30 秒没更新视为 Worker 已退出。
WORKER_STALE_SECONDS = 30
# 排队超过 15 秒还没有 worker 领取，才提示，避免正常领取瞬间的噪声。
QUEUE_HINT_SECONDS = 15


def record_worker_heartbeat(
    db: Session, worker_id: str, pid: int, started_at: datetime
) -> None:
    row = db.get(WorkerHeartbeat, worker_id)
    now = utcnow()
    if row is None:
        db.add(
            WorkerHeartbeat(
                worker_id=worker_id, pid=pid, started_at=started_at, last_seen_at=now
            )
        )
    else:
        row.pid = pid
        row.last_seen_at = now
    db.commit()


def clear_worker_heartbeat(db: Session, worker_id: str) -> None:
    db.execute(delete(WorkerHeartbeat).where(WorkerHeartbeat.worker_id == worker_id))
    db.commit()


def worker_last_seen(db: Session) -> datetime | None:
    """读不到心跳表（库未迁移）时按离线处理，不把健康检查打成 500。"""
    try:
        return db.scalar(select(func.max(WorkerHeartbeat.last_seen_at)))
    except SQLAlchemyError:
        db.rollback()
        return None


def is_fresh(last_seen: datetime | None) -> bool:
    if last_seen is None:
        return False
    return (utcnow() - last_seen).total_seconds() <= WORKER_STALE_SECONDS


def worker_online(db: Session, last_seen: datetime | None = None) -> bool:
    seen = last_seen if last_seen is not None else worker_last_seen(db)
    return is_fresh(seen)


def queue_diagnosis(db: Session, queued_at: datetime) -> dict | None:
    """排队过久时给出可执行诊断；正常领取耗时内返回 None。"""
    waiting = int((utcnow() - queued_at).total_seconds())
    if waiting < QUEUE_HINT_SECONDS:
        return None
    online = worker_online(db)
    if online:
        message = f"已排队 {waiting} 秒；Worker 在线，仍在处理其它任务，请稍候。"
    else:
        message = (
            f"已排队 {waiting} 秒仍没有 Worker 领取：请启动 Worker"
            "（uv run --project server python -m app.worker），"
            "并确认它与 API 使用同一个 DATABASE_URL。"
        )
    return {"waiting_seconds": waiting, "worker_online": online, "message": message}
