"""任务 C-1：生成链路、证据闸门、任务恢复与学习结果 API。"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.config import Settings
from app.core.security import hash_password
from app.db import Base
from app.main import create_app
from app.models import (
    Analysis,
    AnalysisJob,
    CardEvidence,
    KnowledgeCard,
    LlmCall,
    TranscriptSegment,
    User,
    utcnow,
)
from app.services.evidence import validate_analysis
from app.services.llm import FakeLlmClient
from app.worker import claim_job, recover_interrupted_jobs

from conftest import EXTENSION_ORIGIN, WEB_ORIGIN, login, web_headers

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "llm"

VIDEO = {
    "platform": "bilibili",
    "platform_video_id": "BV1GJ411x7h7",
    "part_key": "1",
    "part_number": 1,
    "title": "计算机网络 第 2 讲",
    "uploader_name": "示例 UP",
    "original_url": "https://www.bilibili.com/video/BV1GJ411x7h7/?p=1",
}

TRACK = {
    "source_type": "uploaded_srt",
    "track_hash": "a" * 64,
    "file_name": "tcp.srt",
    "pipeline_version": "local-v1",
    "quality": {"status": "usable"},
    "segments": [
        {
            "segment_index": index,
            "source_block_index": index,
            "start_seconds": float(index * 10),
            "end_seconds": float(index * 10 + 10),
            "raw_text": f"第 {index} 段字幕",
            "normalized_text": f"第 {index} 段字幕",
        }
        for index in range(6)
    ],
}


def load_fixture(name: str, segment_ids: list[str] | None = None) -> dict:
    content = (FIXTURES / f"{name}.json").read_text(encoding="utf-8")
    for index, segment_id in enumerate(segment_ids or []):
        content = content.replace(f"__SEG{index}__", segment_id)
    return json.loads(content)


def fixture_text(name: str, segment_ids: list[str] | None = None) -> str:
    return json.dumps(load_fixture(name, segment_ids), ensure_ascii=False)


def create_video(client: TestClient, csrf: str, part_key: str = "1") -> str:
    payload = {**VIDEO, "part_key": part_key}
    response = client.post("/api/v1/videos", json=payload, headers=web_headers(csrf))
    assert response.status_code == 201, response.text
    return response.json()["data"]["video"]["video_id"]


def upload_track(
    client: TestClient,
    csrf: str,
    video_id: str,
    hash_char: str = "a",
) -> tuple[str, list[str]]:
    payload = {**TRACK, "track_hash": hash_char * 64}
    response = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=payload,
        headers=web_headers(csrf),
    )
    assert response.status_code in (200, 201), response.text
    data = response.json()["data"]
    return data["track"]["track_id"], [item["segment_id"] for item in data["segments"]]


def submit(
    client: TestClient,
    csrf: str,
    video_id: str,
    *,
    key: str = "job-1",
    track_id: str | None = None,
    client_page_key: str | None = None,
):
    body: dict[str, str] = {"idempotency_key": key}
    if track_id is not None:
        body["subtitle_track_id"] = track_id
    if client_page_key is not None:
        body["client_page_key"] = client_page_key
    return client.post(
        f"/api/v1/videos/{video_id}/analyses",
        json=body,
        headers=web_headers(csrf),
    )


def run_next(
    app,
    *,
    segment_ids: list[str],
    responses: dict[str, list[str]] | None = None,
    errors: dict[str, list[str]] | None = None,
    finish_reasons: dict[str, list[str]] | None = None,
) -> tuple[str, bool]:
    job_id = claim_job(app.state.session_factory)
    assert job_id is not None
    llm = FakeLlmClient(
        segment_ids=segment_ids,
        responses=responses,
        errors=errors,
        finish_reasons=finish_reasons,
    )
    from app.services.analysis_service import run_job

    ok = run_job(app.state.session_factory, app.state.settings, job_id, llm=llm)
    return job_id, ok


def job_data(client: TestClient, job_id: str) -> dict:
    response = client.get(f"/api/v1/jobs/{job_id}")
    assert response.status_code == 200, response.text
    return response.json()["data"]


def clear_retry_delay(app, job_id: str) -> None:
    with app.state.session_factory() as db:
        job = db.get(AnalysisJob, job_id)
        job.next_attempt_at = utcnow() - timedelta(seconds=1)
        db.commit()


def analysis_count(app, job_id: str | None = None) -> int:
    with app.state.session_factory() as db:
        statement = select(func.count()).select_from(Analysis)
        if job_id:
            statement = statement.where(Analysis.job_id == job_id)
        return db.scalar(statement) or 0


@pytest.fixture
def workspace(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    track_id, segment_ids = upload_track(client, csrf, video_id)
    return {
        "client": client,
        "csrf": csrf,
        "video_id": video_id,
        "track_id": track_id,
        "segment_ids": segment_ids,
    }


def test_succeeded_video_keeps_failed_job_count(workspace, app) -> None:
    client = workspace["client"]
    csrf = workspace["csrf"]
    video_id = workspace["video_id"]

    assert submit(client, csrf, video_id, key="failed-first").status_code == 202
    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        errors={"quick": ["LLM_AUTH_FAILED"]},
    )
    assert ok is False

    assert submit(client, csrf, video_id, key="succeeded-after").status_code == 202
    _, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is True

    items = client.get("/api/v1/videos").json()["data"]["items"]
    item = next(row for row in items if row["id"] == video_id)
    assert item["analysis_status"] == "succeeded"
    assert item["failed_job_count"] == 1
    assert item["last_error"] is None


def test_generation_success_has_evidence_and_server_times(workspace, app) -> None:
    client = workspace["client"]
    response = submit(client, workspace["csrf"], workspace["video_id"])
    assert response.status_code == 202, response.text
    created = response.json()["data"]
    assert created["status"] == "queued"
    assert created["analysis_id"] is None

    job_id, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is True
    assert job_id == created["job_id"]

    job = job_data(client, job_id)
    assert job["status"] == "succeeded"
    assert job["progress"] == 1.0
    assert job["error"] is None
    analysis_id = job["result"]["analysis_id"]
    assert analysis_id

    learning = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]
    assert learning["analysis"]["id"] == analysis_id
    assert learning["analysis"]["status"] == "published"
    assert learning["quick_summary"]["headline"]
    assert 3 <= len(learning["quick_summary"]["bullets"]) <= 5
    assert learning["detailed_summary"]["overview"]

    chapters = learning["detailed_summary"]["chapters"]
    assert len(chapters) == 3
    assert [chapter["index"] for chapter in chapters] == [1, 2, 3]
    assert chapters[0]["start_seconds"] == 0.0
    assert chapters[0]["end_seconds"] == 20.0
    assert chapters[1]["start_seconds"] == 20.0
    assert chapters[2]["end_seconds"] == 60.0
    assert all(chapter["evidence"] for chapter in chapters)

    cards = learning["cards"]
    assert len(cards) == 6
    for card in cards:
        assert card["type"] in {
            "fact",
            "concept",
            "method",
            "pitfall",
            "highlight",
            "quote",
            "opinion",
            "context",
        }
        assert card["status"] == "suggested"
        assert card["starred"] is False
        assert card["user_title"] is None
        assert card["evidence"]
    assert learning["warnings"] == []

    # SQL 断言：每张卡都有证据，且证据属于本次视频的字幕轨道。
    with app.state.session_factory() as db:
        stored_cards = db.scalars(select(KnowledgeCard)).all()
        assert stored_cards
        for card in stored_cards:
            evidence_rows = db.scalars(
                select(CardEvidence).where(CardEvidence.card_id == card.id)
            ).all()
            assert evidence_rows
            for row in evidence_rows:
                segment = db.get(TranscriptSegment, row.segment_id)
                assert segment is not None
                assert segment.track_id == workspace["track_id"]

    with app.state.session_factory() as db:
        calls = db.scalars(select(LlmCall).order_by(LlmCall.created_at.asc())).all()
        assert sorted(call.purpose for call in calls) == ["cards", "detailed", "quick"]
        assert all(call.raw_response for call in calls)
        assert all(call.parse_attempts == 1 for call in calls)
        assert all(call.prompt_hash for call in calls)


def test_model_supplied_times_are_ignored(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"])
    job_id = created.json()["data"]["job_id"]
    claimed_id, ok = run_next(app, segment_ids=workspace["segment_ids"])
    # 抢到的必须是本次提交的任务，避免串到库里其他 job 上。
    assert claimed_id == job_id
    assert ok is True

    learning = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]
    # detailed fixture 的第一章故意带 start_seconds=9999，卡片带 8888。
    summary_dump = json.dumps(learning["detailed_summary"], ensure_ascii=False)
    cards_dump = json.dumps(learning["cards"], ensure_ascii=False)
    assert "9999" not in summary_dump, summary_dump
    assert "8888" not in cards_dump, cards_dump
    assert learning["detailed_summary"]["chapters"][0]["start_seconds"] == 0.0


def test_validate_analysis_recomputes_times_from_segments(workspace) -> None:
    """不走 Worker/API：模型给的时间必须被字幕片段时间覆盖。"""
    segment_ids = workspace["segment_ids"]
    with workspace["client"].app.state.session_factory() as db:
        segments = list(
            db.scalars(
                select(TranscriptSegment)
                .where(TranscriptSegment.track_id == workspace["track_id"])
                .order_by(TranscriptSegment.segment_index.asc())
            ).all()
        )
        clean, _warnings = validate_analysis(
            quick=load_fixture("quick", segment_ids),
            detailed=load_fixture("detailed", segment_ids),
            cards=load_fixture("cards", segment_ids),
            allowed=segments,
        )

    payload = json.dumps(
        {"detailed": clean["detailed"], "cards": clean["cards"]}, ensure_ascii=False
    )
    assert "9999" not in payload, payload
    assert "8888" not in payload, payload
    chapters = clean["detailed"]["chapters"]
    assert chapters[0]["start_seconds"] == 0.0
    assert chapters[0]["end_seconds"] == 20.0
    assert all(
        chapter["start_seconds"] == min(
            item["start_seconds"] for item in chapter["evidence"]
        )
        for chapter in chapters
    )


def test_unknown_segment_card_is_dropped_with_warning(workspace, app) -> None:
    client = workspace["client"]
    cards = load_fixture("cards", workspace["segment_ids"])
    cards["cards"].append(
        {
            "type": "fact",
            "title": "越权卡片",
            "explanation": "这张卡引用了不存在的字幕片段，必须被整卡丢弃。",
            "key_points": [],
            "segment_ids": ["not-a-real-segment"],
        }
    )
    submit(client, workspace["csrf"], workspace["video_id"])
    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        responses={"cards": [json.dumps(cards, ensure_ascii=False)]},
    )
    assert ok is True
    learning = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]
    assert len(learning["cards"]) == 6
    assert any("卡片 7" in warning for warning in learning["warnings"])

    # 全部卡片非法 → EVIDENCE_INVALID，且不写 analyses 行。
    invalid_cards = {
        "cards": [
            {
                "type": "fact",
                "title": f"非法卡片 {index}",
                "explanation": "引用了不存在的字幕片段。",
                "key_points": [],
                "segment_ids": ["missing"],
            }
            for index in range(4)
        ]
    }
    second = submit(
        client, workspace["csrf"], workspace["video_id"], key="job-invalid-cards"
    )
    assert second.status_code == 202, second.text
    second_job = second.json()["data"]["job_id"]
    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        responses={"cards": [json.dumps(invalid_cards, ensure_ascii=False)]},
    )
    assert ok is False
    job = job_data(client, second_job)
    assert job["status"] == "failed"
    assert job["error"]["code"] == "EVIDENCE_INVALID"
    assert analysis_count(app, second_job) == 0
    # 旧 published 分析仍可读，不被失败任务污染。
    learning = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]
    assert learning["analysis"] is not None


def test_segments_from_other_video_are_rejected(workspace, app) -> None:
    client = workspace["client"]
    other_video = create_video(client, workspace["csrf"], part_key="2")
    _, foreign_segment_ids = upload_track(
        client, workspace["csrf"], other_video, hash_char="b"
    )

    submit(client, workspace["csrf"], workspace["video_id"], key="job-foreign")
    _, ok = run_next(app, segment_ids=foreign_segment_ids)
    assert ok is False
    with app.state.session_factory() as db:
        job = db.scalars(
            select(AnalysisJob).order_by(AnalysisJob.created_at.desc()).limit(1)
        ).first()
        assert job is not None
        job_id = job.id
    job = job_data(client, job_id)
    assert job["status"] == "failed"
    assert job["error"]["code"] == "EVIDENCE_INVALID"
    assert analysis_count(app, job_id) == 0


def test_json_repair_once_then_success(workspace, app) -> None:
    client = workspace["client"]
    submit(client, workspace["csrf"], workspace["video_id"], key="job-repair-ok")
    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        responses={
            "quick": ["{这不是 JSON"],
            "repair": [fixture_text("quick")],
        },
    )
    assert ok is True
    with app.state.session_factory() as db:
        calls = db.scalars(
            select(LlmCall).where(LlmCall.purpose.in_(("quick", "repair")))
        ).all()
        assert len(calls) == 2
        assert all(call.parse_attempts == 2 for call in calls)


def test_json_repair_failure_records_two_calls(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"], key="job-repair-bad")
    job_id = created.json()["data"]["job_id"]
    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        responses={
            "quick": ["{坏 JSON"],
            "repair": ["还是坏的 JSON"],
        },
    )
    assert ok is False
    job = job_data(client, job_id)
    assert job["error"]["code"] == "JSON_INVALID"
    with app.state.session_factory() as db:
        calls = db.scalars(
            select(LlmCall).where(LlmCall.job_id == job_id).order_by(LlmCall.created_at)
        ).all()
        assert [call.purpose for call in calls] == ["quick", "repair"]
        assert all(call.parse_attempts == 2 for call in calls)
    assert analysis_count(app) == 0


def test_idempotency_and_single_active_job(client, make_user, workspace) -> None:
    client = workspace["client"]
    first = submit(client, workspace["csrf"], workspace["video_id"], key="dup")
    assert first.status_code == 202
    job_id = first.json()["data"]["job_id"]

    repeated = submit(client, workspace["csrf"], workspace["video_id"], key="dup")
    assert repeated.status_code == 200
    assert repeated.json()["data"]["job_id"] == job_id

    other_key = submit(client, workspace["csrf"], workspace["video_id"], key="dup-2")
    assert other_key.status_code == 200
    assert other_key.json()["data"]["job_id"] == job_id

    track_two, _ = upload_track(
        client, workspace["csrf"], workspace["video_id"], hash_char="c"
    )
    conflict = submit(
        client,
        workspace["csrf"],
        workspace["video_id"],
        key="dup",
        track_id=track_two,
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"

    mismatch = submit(
        client,
        workspace["csrf"],
        workspace["video_id"],
        key="dup-3",
        client_page_key="bilibili:BV1GJ411x7h7:9",
    )
    assert mismatch.status_code == 409
    assert mismatch.json()["error"]["code"] == "VIDEO_CONTEXT_MISMATCH"

    # 无字幕的第二个视频：422。
    empty_video = create_video(client, workspace["csrf"], part_key="3")
    missing = submit(client, workspace["csrf"], empty_video, key="no-track")
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "SUBTITLE_NOT_FOUND"


def test_new_key_after_success_creates_new_job(workspace, app) -> None:
    client = workspace["client"]
    first = submit(client, workspace["csrf"], workspace["video_id"], key="round-1")
    first_id = first.json()["data"]["job_id"]
    _, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is True

    second = submit(client, workspace["csrf"], workspace["video_id"], key="round-2")
    assert second.status_code == 202
    assert second.json()["data"]["job_id"] != first_id


def test_transcript_over_50k_chars_fails_readably(workspace, app) -> None:
    client = workspace["client"]
    long_text = "长" * 20_000
    payload = {
        **TRACK,
        "track_hash": "d" * 64,
        "segments": [
            {
                "segment_index": index,
                "source_block_index": index,
                "start_seconds": float(index * 10),
                "end_seconds": float(index * 10 + 9),
                "raw_text": long_text,
                "normalized_text": long_text,
            }
            for index in range(3)
        ],
    }
    response = client.post(
        f"/api/v1/videos/{workspace['video_id']}/transcripts",
        json=payload,
        headers=web_headers(workspace["csrf"]),
    )
    assert response.status_code == 201, response.text
    segment_ids = [
        item["segment_id"] for item in response.json()["data"]["segments"]
    ]

    created = submit(client, workspace["csrf"], workspace["video_id"], key="too-long")
    job_id = created.json()["data"]["job_id"]
    _, ok = run_next(app, segment_ids=segment_ids)
    assert ok is False
    job = job_data(client, job_id)
    assert job["status"] == "failed"
    assert job["error"]["code"] == "TRANSCRIPT_TOO_LONG"
    assert "5 万字" in job["error"]["message"]


def test_worker_restart_requeues_interrupted_job_without_duplicate(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"], key="restart")
    job_id = created.json()["data"]["job_id"]
    assert claim_job(app.state.session_factory) == job_id
    assert job_data(client, job_id)["status"] == "processing"

    assert recover_interrupted_jobs(app.state.session_factory) == 1
    recovered = job_data(client, job_id)
    assert recovered["status"] == "queued"
    assert recovered["attempts"] == 1
    assert recovered["started_at"] is None
    assert analysis_count(app, job_id) == 0

    completed_id, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert completed_id == job_id
    assert ok is True
    assert job_data(client, job_id)["status"] == "succeeded"
    assert analysis_count(app, job_id) == 1


def test_worker_restart_does_not_retry_beyond_attempt_limit(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"], key="crash-limit")
    job_id = created.json()["data"]["job_id"]
    for _ in range(2):
        assert claim_job(app.state.session_factory) == job_id
        assert recover_interrupted_jobs(app.state.session_factory) == 1

    job = job_data(client, job_id)
    assert job["status"] == "failed"
    assert job["attempts"] == 2
    assert job["error"]["code"] == "WORKER_INTERRUPTED"
    assert claim_job(app.state.session_factory) is None
    assert analysis_count(app, job_id) == 0


def test_retry_backoff_then_exhausted(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"], key="retry")
    job_id = created.json()["data"]["job_id"]

    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        errors={"quick": ["LLM_TIMEOUT"]},
    )
    assert ok is False
    job = job_data(client, job_id)
    assert job["status"] == "queued"
    assert job["attempts"] == 1
    assert job["error"]["code"] == "LLM_TIMEOUT"
    assert claim_job(app.state.session_factory) is None  # 3 秒退避期内不抢

    clear_retry_delay(app, job_id)
    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        errors={"quick": ["LLM_TIMEOUT"]},
    )
    assert ok is False
    job = job_data(client, job_id)
    assert job["status"] == "failed"
    assert job["attempts"] == 2

    retry = client.post(
        f"/api/v1/jobs/{job_id}/retry", headers=web_headers(workspace["csrf"])
    )
    assert retry.status_code == 409
    assert retry.json()["error"]["code"] == "JOB_NOT_RETRYABLE"


def test_learning_is_empty_without_published(workspace) -> None:
    response = workspace["client"].get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    )
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["analysis"] is None
    assert data["quick_summary"] is None
    assert data["detailed_summary"] == {"overview": "", "chapters": []}
    assert data["cards"] == []
    assert data["warnings"] == []


def test_card_patch_only_touches_user_fields(workspace, app, make_user) -> None:
    client = workspace["client"]
    submit(client, workspace["csrf"], workspace["video_id"], key="patch")
    _, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is True
    card = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]["cards"][0]

    response = client.patch(
        f"/api/v1/cards/{card['id']}",
        json={"user_title": "我的标题", "starred": True, "status": "published"},
        headers=web_headers(workspace["csrf"]),
    )
    assert response.status_code == 200, response.text
    updated = response.json()["data"]
    assert updated["title"] == card["title"]
    assert updated["user_title"] == "我的标题"
    assert updated["starred"] is True
    assert updated["status"] == "published"

    forbidden = client.patch(
        f"/api/v1/cards/{card['id']}",
        json={"title": "试图覆盖 AI 原值"},
        headers=web_headers(workspace["csrf"]),
    )
    assert forbidden.status_code == 422

    empty = client.patch(
        f"/api/v1/cards/{card['id']}",
        json={},
        headers=web_headers(workspace["csrf"]),
    )
    assert empty.status_code == 400
    assert empty.json()["error"]["code"] == "INVALID_CARD_PATCH"

    make_user("bob")
    bob = client.__class__(client.app)
    with bob:
        bob_csrf = login(bob, "bob")
        denied = bob.patch(
            f"/api/v1/cards/{card['id']}",
            json={"starred": False},
            headers=web_headers(bob_csrf),
        )
        assert denied.status_code == 404


def test_hidden_card_is_excluded_from_learning_but_evidence_remains(
    workspace, app
) -> None:
    """D-16：用户隐藏的卡片不得再出现在 learning 结果里，但单卡证据仍可读。"""
    client = workspace["client"]
    submit(client, workspace["csrf"], workspace["video_id"], key="hidden-1")
    _, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is True

    cards = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]["cards"]
    target = cards[0]["id"]
    response = client.patch(
        f"/api/v1/cards/{target}",
        json={"status": "hidden"},
        headers=web_headers(workspace["csrf"]),
    )
    assert response.status_code == 200
    assert response.json()["data"]["status"] == "hidden"

    visible = client.get(
        f"/api/v1/videos/{workspace['video_id']}/learning"
    ).json()["data"]["cards"]
    assert target not in [item["id"] for item in visible]
    assert len(visible) == len(cards) - 1

    evidence = client.get(f"/api/v1/cards/{target}/evidence")
    assert evidence.status_code == 200
    assert evidence.json()["data"]["card"]["status"] == "hidden"
    assert evidence.json()["data"]["card"]["evidence"]


def test_list_videos_returns_quick_only_and_active_job(workspace, app) -> None:
    client = workspace["client"]
    submit(client, workspace["csrf"], workspace["video_id"], key="list-1")
    _, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is True

    listing = client.get("/api/v1/videos").json()["data"]
    assert listing["total"] == 1
    item = listing["items"][0]
    assert item["analysis_status"] == "succeeded"
    assert item["subtitle_status"] == "ready"
    assert item["segment_count"] == 6
    assert item["duration_seconds"] == 60.0
    assert item["quick_summary"]["headline"]
    assert "cards" not in item
    assert "detailed_summary" not in item

    submit(client, workspace["csrf"], workspace["video_id"], key="list-2")
    listing = client.get("/api/v1/videos").json()["data"]
    item = listing["items"][0]
    assert item["analysis_status"] == "queued"
    assert item["active_job"]["status"] == "queued"
    assert item["quick_summary"] is not None


def test_spa_fallback_serves_index_and_keeps_api_404(tmp_path) -> None:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>knowflow-app</html>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log('kf')", encoding="utf-8")
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{(tmp_path / 'spa.db').as_posix()}",
        web_dist_dir=dist,
        llm_provider="fake",
        deepseek_api_key="",
    )
    application = create_app(settings)
    Base.metadata.create_all(application.state.engine)
    with TestClient(application) as client:
        page = client.get("/videos/abc")
        assert page.status_code == 200
        assert "knowflow-app" in page.text

        asset = client.get("/assets/app.js")
        assert asset.status_code == 200
        assert "console.log" in asset.text

        missing = client.get("/api/v1/unknown")
        assert missing.status_code == 404
        assert missing.headers["content-type"].startswith("application/json")
        assert missing.json()["error"]["code"] == "NOT_FOUND"
    application.state.engine.dispose()


def test_spa_fallback_without_dist_is_404(tmp_path) -> None:
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{(tmp_path / 'spa-missing.db').as_posix()}",
        web_dist_dir=tmp_path / "missing-dist",
        llm_provider="fake",
        deepseek_api_key="",
    )
    application = create_app(settings)
    with TestClient(application) as client:
        assert client.get("/videos/abc").status_code == 404
    application.state.engine.dispose()


def test_not_configured_key_fails_without_analyses(tmp_path) -> None:
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{(tmp_path / 'nokey.db').as_posix()}",
        web_origins=WEB_ORIGIN,
        extension_origins=EXTENSION_ORIGIN,
        llm_provider="deepseek",
        deepseek_api_key="",
    )
    application = create_app(settings)
    Base.metadata.create_all(application.state.engine)
    with TestClient(application) as client:
        with application.state.session_factory() as db:
            db.add(
                User(
                    username="alice",
                    password_hash=hash_password("correct-password-123"),
                )
            )
            db.commit()
        csrf = login(client, "alice")
        video_id = create_video(client, csrf)
        upload_track(client, csrf, video_id)

        response = submit(client, csrf, video_id, key="nokey")
        assert response.status_code == 202
        created = response.json()["data"]
        assert created["status"] == "failed"
        job = job_data(client, created["job_id"])
        assert job["status"] == "failed"
        assert job["error"]["code"] == "LLM_NOT_CONFIGURED"
        assert job["attempts"] == 0
        assert analysis_count(application, created["job_id"]) == 0

        retry = client.post(
            f"/api/v1/jobs/{created['job_id']}/retry",
            headers=web_headers(csrf),
        )
        assert retry.status_code == 200
        assert retry.json()["data"]["status"] == "queued"
    application.state.engine.dispose()


def test_new_neutral_card_types_are_accepted(workspace) -> None:
    segment_ids = workspace["segment_ids"]
    quick = load_fixture("quick", segment_ids)
    detailed = load_fixture("detailed", segment_ids)
    cards = load_fixture("cards", segment_ids)
    cards["cards"][0]["type"] = "highlight"
    cards["cards"][1]["type"] = "quote"
    cards["cards"][2]["type"] = "opinion"
    cards["cards"][3]["type"] = "context"

    with workspace["client"].app.state.session_factory() as db:
        segments = list(
            db.scalars(
                select(TranscriptSegment)
                .where(TranscriptSegment.track_id == workspace["track_id"])
                .order_by(TranscriptSegment.segment_index.asc())
            ).all()
        )
        clean, warnings = validate_analysis(
            quick=quick,
            detailed=detailed,
            cards=cards,
            allowed=segments,
        )

    assert [card["type"] for card in clean["cards"][:4]] == [
        "highlight",
        "quote",
        "opinion",
        "context",
    ]
    assert warnings == []


def test_evidence_gate_drops_bad_chapters_directly(workspace) -> None:
    segment_ids = workspace["segment_ids"]
    quick = load_fixture("quick", segment_ids)
    cards = load_fixture("cards", segment_ids)
    detailed = load_fixture("detailed", segment_ids)
    detailed["chapters"] = [
        detailed["chapters"][0],
        {
            "title": "未知片段章节",
            "summary": "这一章引用了输入里不存在的片段，必须被丢弃。",
            "start_segment_id": "missing",
            "end_segment_id": segment_ids[0],
        },
        {
            "title": "倒序章节",
            "summary": "这一章的结束片段早于开始片段，必须被丢弃。",
            "start_segment_id": segment_ids[4],
            "end_segment_id": segment_ids[2],
        },
    ]

    with workspace["client"].app.state.session_factory() as db:
        segments = db.scalars(
            select(TranscriptSegment)
            .where(TranscriptSegment.track_id == workspace["track_id"])
            .order_by(TranscriptSegment.segment_index.asc())
        ).all()
        clean, warnings = validate_analysis(
            quick=quick,
            detailed=detailed,
            cards=cards,
            allowed=list(segments),
        )
    assert len(clean["detailed"]["chapters"]) == 1
    assert len(clean["cards"]) == 6
    assert any("章节 2" in warning for warning in warnings)
    assert any("章节 3" in warning for warning in warnings)
