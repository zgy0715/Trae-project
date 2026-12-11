"""Worker 心跳，以及「排队但没人领取」的可执行诊断。"""

from __future__ import annotations

import time
from datetime import timedelta

from sqlalchemy import select

from app.models import AnalysisJob, WorkerHeartbeat, utcnow
from app.services.worker_health import (
    QUEUE_HINT_SECONDS,
    WORKER_STALE_SECONDS,
    clear_worker_heartbeat,
    queue_diagnosis,
    record_worker_heartbeat,
    worker_online,
)
from app.worker import HeartbeatThread, claim_job

from conftest import login
from test_analysis import create_video, job_data, submit, upload_track


def queued_job(client, app, make_user, *, key: str, waited_seconds: int = 0) -> str:
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    upload_track(client, csrf, video_id)
    created = submit(client, csrf, video_id, key=key)
    assert created.status_code == 202, created.text
    job_id = created.json()["data"]["job_id"]
    if waited_seconds:
        with app.state.session_factory() as db:
            job = db.get(AnalysisJob, job_id)
            job.created_at = utcnow() - timedelta(seconds=waited_seconds)
            db.commit()
    return job_id


def test_heartbeat_upserts_one_row_and_clears(app) -> None:
    with app.state.session_factory() as db:
        assert worker_online(db) is False
        record_worker_heartbeat(db, "worker-1", 100, utcnow())

    with app.state.session_factory() as db:
        rows = list(db.scalars(select(WorkerHeartbeat)).all())
        assert len(rows) == 1
        assert rows[0].pid == 100
        record_worker_heartbeat(db, "worker-1", 200, utcnow())

    with app.state.session_factory() as db:
        rows = list(db.scalars(select(WorkerHeartbeat)).all())
        assert len(rows) == 1
        assert rows[0].pid == 200
        assert worker_online(db) is True
        clear_worker_heartbeat(db, "worker-1")

    with app.state.session_factory() as db:
        assert worker_online(db) is False


def test_stale_heartbeat_is_offline(app) -> None:
    with app.state.session_factory() as db:
        db.add(
            WorkerHeartbeat(
                worker_id="stale",
                pid=1,
                started_at=utcnow(),
                last_seen_at=utcnow() - timedelta(seconds=WORKER_STALE_SECONDS + 5),
            )
        )
        db.commit()
        assert worker_online(db) is False


def test_fresh_queue_has_no_diagnosis_noise(client, app, make_user) -> None:
    job_id = queued_job(client, app, make_user, key="fresh")
    assert job_data(client, job_id)["queue_diagnosis"] is None


def test_queued_job_reports_missing_worker_with_fix_steps(client, app, make_user) -> None:
    job_id = queued_job(
        client, app, make_user, key="stuck", waited_seconds=QUEUE_HINT_SECONDS + 60
    )

    job = job_data(client, job_id)
    assert job["status"] == "queued"
    hint = job["queue_diagnosis"]
    assert hint is not None
    assert hint["worker_online"] is False
    assert hint["waiting_seconds"] >= QUEUE_HINT_SECONDS
    assert "Worker" in hint["message"]
    assert "DATABASE_URL" in hint["message"]

    # 任务页用视频列表而不是逐条 job 详情，列表项也要带出同一条诊断。
    items = client.get("/api/v1/videos?filter=running").json()["data"]["items"]
    active = next(item for item in items if item["active_job"])["active_job"]
    assert active["queue_diagnosis"]["worker_online"] is False


def test_diagnosis_says_busy_when_worker_is_alive(client, app, make_user) -> None:
    job_id = queued_job(
        client, app, make_user, key="busy", waited_seconds=QUEUE_HINT_SECONDS + 5
    )
    with app.state.session_factory() as db:
        record_worker_heartbeat(db, "worker-alive", 4321, utcnow())

    hint = job_data(client, job_id)["queue_diagnosis"]
    assert hint["worker_online"] is True
    assert "DATABASE_URL" not in hint["message"]
    assert "Worker 在线" in hint["message"]

    # 被领取后不再属于“排队”，诊断消失。
    assert claim_job(app.state.session_factory) == job_id
    assert job_data(client, job_id)["queue_diagnosis"] is None


def test_health_exposes_worker_status(client, app) -> None:
    data = client.get("/api/v1/health").json()["data"]
    assert data["worker"] == {"online": False, "last_seen_at": None}

    with app.state.session_factory() as db:
        record_worker_heartbeat(db, "worker-health", 1, utcnow())

    data = client.get("/api/v1/health").json()["data"]
    assert data["worker"]["online"] is True
    assert data["worker"]["last_seen_at"].endswith("Z")


def test_heartbeat_thread_keeps_worker_online(app, monkeypatch) -> None:
    import app.worker as worker_module

    monkeypatch.setattr(worker_module, "HEARTBEAT_INTERVAL_SECONDS", 0.05)
    thread = HeartbeatThread(app.state.session_factory, "thread-worker", utcnow())
    thread.start()
    try:
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            with app.state.session_factory() as db:
                if db.get(WorkerHeartbeat, "thread-worker") is not None:
                    break
            time.sleep(0.02)
        with app.state.session_factory() as db:
            assert worker_online(db) is True
    finally:
        thread.stop()


def test_queue_diagnosis_threshold_is_measured_in_seconds(app) -> None:
    with app.state.session_factory() as db:
        assert queue_diagnosis(db, utcnow()) is None
        hint = queue_diagnosis(
            db, utcnow() - timedelta(seconds=QUEUE_HINT_SECONDS + 1)
        )
        assert hint is not None
        assert hint["worker_online"] is False
