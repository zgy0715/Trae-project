"""多窗口提交与重试走真实 HTTP，不能重复排队或串用字幕。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select

from app.models import AnalysisJob, utcnow
from conftest import login, web_headers
from test_analysis import create_video, submit, upload_track


@pytest.fixture
def workspace(client, make_user, app):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    track_id, _ = upload_track(client, csrf, video_id)
    return {"app": app, "client": client, "csrf": csrf,
        "video_id": video_id, "track_id": track_id}


def simultaneous_submissions(ctx, requests):
    """放大未持有写事务的检查/写入窗口；已有写事务时不阻塞另一写者。"""
    start = Barrier(len(requests))
    unchecked = Barrier(len(requests))
    engine = ctx["app"].state.engine

    def align_unprotected_checks(connection, cursor, statement, parameters, context, many):
        if (statement.lstrip().startswith("SELECT")
            and "analysis_jobs.status IN" in statement
            and not cursor.connection.in_transaction):
            unchecked.wait(timeout=5)

    def align_unprotected_retry(connection, cursor, statement, parameters, context, many):
        if (statement.lstrip().startswith("UPDATE analysis_jobs SET")
            and not cursor.connection.in_transaction):
            unchecked.wait(timeout=5)

    def post(request):
        path, payload = request
        with TestClient(ctx["app"], cookies=dict(ctx["client"].cookies),
            raise_server_exceptions=False) as peer:
            start.wait(timeout=5)
            return peer.post(path, json=payload, headers=web_headers(ctx["csrf"]))

    event.listen(engine, "after_cursor_execute", align_unprotected_checks)
    event.listen(engine, "before_cursor_execute", align_unprotected_retry)
    try:
        with ThreadPoolExecutor(max_workers=len(requests)) as pool:
            return list(pool.map(post, requests))
    finally:
        event.remove(engine, "after_cursor_execute", align_unprotected_checks)
        event.remove(engine, "before_cursor_execute", align_unprotected_retry)


def active_jobs(ctx):
    with ctx["app"].state.session_factory() as db:
        return list(db.scalars(select(AnalysisJob).where(
            AnalysisJob.video_id == ctx["video_id"],
            AnalysisJob.status.in_(("queued", "running")),
        )).all())


@pytest.mark.parametrize("same_key", [True, False])
def test_two_windows_share_one_active_job(workspace, same_key):
    ctx = workspace
    path = f"/api/v1/videos/{ctx['video_id']}/analyses"
    responses = simultaneous_submissions(ctx, [
        (path, {"idempotency_key": "same", "subtitle_track_id": ctx["track_id"]}),
        (path, {"idempotency_key": "same" if same_key else "other",
            "subtitle_track_id": ctx["track_id"]}),
    ])
    assert sorted(r.status_code for r in responses) == [200, 202], [r.text for r in responses]
    assert len({r.json()["data"]["job_id"] for r in responses}) == 1
    assert len(active_jobs(ctx)) == 1


@pytest.mark.parametrize("same_key", [True, False])
def test_two_windows_with_different_subtitles_do_not_reuse_wrong_job(workspace, same_key):
    ctx = workspace
    second_track, _ = upload_track(ctx["client"], ctx["csrf"], ctx["video_id"], "b")
    path = f"/api/v1/videos/{ctx['video_id']}/analyses"
    responses = simultaneous_submissions(ctx, [
        (path, {"idempotency_key": "first", "subtitle_track_id": ctx["track_id"]}),
        (path, {"idempotency_key": "first" if same_key else "second",
            "subtitle_track_id": second_track}),
    ])
    assert sorted(r.status_code for r in responses) == [202, 409], [r.text for r in responses]
    conflict = next(r for r in responses if r.status_code == 409)
    expected = "IDEMPOTENCY_CONFLICT" if same_key else "ANALYSIS_IN_PROGRESS"
    assert conflict.json()["error"]["code"] == expected
    assert len(active_jobs(ctx)) == 1


def test_same_key_for_two_videos_is_a_conflict(workspace):
    ctx = workspace
    other_video = create_video(ctx["client"], ctx["csrf"], part_key="2")
    other_track, _ = upload_track(ctx["client"], ctx["csrf"], other_video)
    responses = simultaneous_submissions(ctx, [
        (f"/api/v1/videos/{ctx['video_id']}/analyses",
            {"idempotency_key": "shared", "subtitle_track_id": ctx["track_id"]}),
        (f"/api/v1/videos/{other_video}/analyses",
            {"idempotency_key": "shared", "subtitle_track_id": other_track}),
    ])
    assert sorted(r.status_code for r in responses) == [202, 409], [r.text for r in responses]
    conflict = next(r for r in responses if r.status_code == 409)
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"
    with ctx["app"].state.session_factory() as db:
        assert len(list(db.scalars(select(AnalysisJob)).all())) == 1


def failed_job(ctx):
    response = submit(ctx["client"], ctx["csrf"], ctx["video_id"], key="failed")
    assert response.status_code == 202
    job_id = response.json()["data"]["job_id"]
    with ctx["app"].state.session_factory() as db:
        job = db.get(AnalysisJob, job_id)
        job.status = "failed"
        job.attempts = 1
        job.error_code = "LLM_TIMEOUT"
        job.error_message = "上次整理超时"
        job.finished_at = utcnow()
        db.commit()
    return job_id


@pytest.mark.parametrize("changed_track", [True, False])
def test_retry_cannot_requeue_old_track_while_new_task_is_active(workspace, changed_track):
    ctx = workspace
    old_id = failed_job(ctx)
    new_track = ctx["track_id"]
    if changed_track:
        new_track, _ = upload_track(ctx["client"], ctx["csrf"], ctx["video_id"], "b")
    new = submit(ctx["client"], ctx["csrf"], ctx["video_id"], key="new", track_id=new_track)
    assert new.status_code == 202
    retry = ctx["client"].post(f"/api/v1/jobs/{old_id}/retry", headers=web_headers(ctx["csrf"]))
    assert retry.status_code == 409, retry.text
    assert retry.json()["error"]["code"] == "ANALYSIS_IN_PROGRESS"
    jobs = active_jobs(ctx)
    assert len(jobs) == 1
    assert jobs[0].subtitle_track_id == new_track
    old = ctx["client"].get(f"/api/v1/jobs/{old_id}").json()["data"]
    assert old["status"] == "failed"
    assert old["error"]["code"] == "LLM_TIMEOUT"


def test_retry_and_new_submission_share_the_active_slot(workspace):
    ctx = workspace
    old_id = failed_job(ctx)
    responses = simultaneous_submissions(ctx, [
        (f"/api/v1/jobs/{old_id}/retry", None),
        (f"/api/v1/videos/{ctx['video_id']}/analyses",
            {"idempotency_key": "new", "subtitle_track_id": ctx["track_id"]}),
    ])
    assert all(r.status_code in (200, 202, 409) for r in responses), [r.text for r in responses]
    assert any(r.status_code in (200, 202) for r in responses)
    assert len(active_jobs(ctx)) == 1


def test_simultaneous_retries_do_not_reset_each_other(workspace):
    ctx = workspace
    old_id = failed_job(ctx)
    path = f"/api/v1/jobs/{old_id}/retry"
    responses = simultaneous_submissions(ctx, [(path, None), (path, None)])
    assert sorted(r.status_code for r in responses) == [200, 409], [r.text for r in responses]
    conflict = next(r for r in responses if r.status_code == 409)
    assert conflict.json()["error"]["code"] == "JOB_NOT_RETRYABLE"
    jobs = active_jobs(ctx)
    assert len(jobs) == 1
    assert jobs[0].id == old_id
    assert jobs[0].attempts == 1
