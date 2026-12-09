"""任务 KB-1：有范围问答、引用二次校验与拒答。"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.models import LlmCall, QaMessage, QaThread, TranscriptSegment
from app.services.qa import FakeQaClient, QaAnswer, build_evidence_pack, run_qa

from conftest import login, web_headers  # noqa: F401
from kb_helpers import seed_dataset

QA_EVAL = Path(__file__).resolve().parents[2] / "docs" / "fixtures" / "qa_eval.json"


def create_kb(client, csrf, name: str) -> str:
    response = client.post(
        "/api/v1/knowledge-bases",
        json={"name": name},
        headers=web_headers(csrf),
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]["id"]


def add_video(client, csrf, kb_id: str, video_id: str) -> None:
    response = client.post(
        f"/api/v1/knowledge-bases/{kb_id}/videos",
        json={"video_id": video_id},
        headers=web_headers(csrf),
    )
    assert response.status_code in (200, 201), response.text


def ask_api(
    client,
    csrf,
    kb_id: str,
    question: str,
    thread_id: str | None = None,
):
    body: dict = {
        "scope": {"type": "kb", "ids": [kb_id]},
        "question": question,
    }
    if thread_id:
        body["thread_id"] = thread_id
    return client.post("/api/v1/qa", json=body, headers=web_headers(csrf))


@pytest.fixture
def workspace(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    kb_id = create_kb(client, csrf, "问答资料库")
    add_video(client, csrf, kb_id, dataset["tcp"]["video_id"])
    add_video(client, csrf, kb_id, dataset["os"]["video_id"])
    return {
        "client": client,
        "app": app,
        "csrf": csrf,
        "user": user,
        "dataset": dataset,
        "kb_id": kb_id,
    }


def run_direct(
    workspace,
    question: str,
    *,
    override: QaAnswer | None = None,
    kb_id: str | None = None,
):
    with workspace["app"].state.session_factory() as db:
        return run_qa(
            db,
            workspace["app"].state.settings,
            owner_id=workspace["user"].id,
            scope_type="kb",
            scope_ids=[kb_id or workspace["kb_id"]],
            question=question,
            client=FakeQaClient(override),
        )


def test_qa_returns_valid_citations_and_persists_messages(workspace) -> None:
    client = workspace["client"]
    response = ask_api(
        client,
        workspace["csrf"],
        workspace["kb_id"],
        "什么是拥塞窗口 cwnd？",
    )
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["refused"] is False
    assert data["evidence_count"] > 0
    assert data["citations"]
    assert data["suggested_topics"] == []

    with workspace["app"].state.session_factory() as db:
        for citation in data["citations"]:
            assert set(citation) == {
                "index",
                "segment_id",
                "video_id",
                "kb_id",
                "kb_ids",
                "video_title",
                "part_key",
                "start_seconds",
                "end_seconds",
                "text",
            }
            assert citation["kb_id"] == workspace["kb_id"]
            segment = db.get(TranscriptSegment, citation["segment_id"])
            assert segment is not None
            assert segment.start_seconds == citation["start_seconds"]
            assert segment.end_seconds == citation["end_seconds"]
            assert segment.normalized_text == citation["text"]
        assert db.scalar(select(func.count()).select_from(QaThread)) == 1
        messages = db.scalars(select(QaMessage).order_by(QaMessage.created_at)).all()
        assert [message.role for message in messages] == ["user", "assistant"]
        assert json.loads(messages[1].citations) == data["citations"]


@pytest.mark.parametrize(
    "citation",
    [
        {"index": 1, "segment_id": "missing"},
        {"index": 1, "video_id": "foreign-video"},
        {"index": 1, "start_seconds": 999.0},
        {"index": 1, "end_seconds": 999.0},
        {"index": 1, "kb_id": "other-kb"},
        {"index": 999},
    ],
)
def test_invalid_citations_are_dropped(workspace, citation) -> None:
    result = run_direct(
        workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(
            answer="这条回答引用了不存在的证据。",
            citations=[citation],
            model="fake",
        ),
    )
    assert result["refused"] is True
    assert result["citations"] == []
    assert result["answer"].startswith("已检索到的资料不足以回答这个问题")


def test_valid_override_citation_is_kept(workspace) -> None:
    result = run_direct(
        workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(
            answer="根据证据 [1] 可以回答。",
            citations=[{"index": 1}],
            model="fake",
        ),
    )
    assert result["refused"] is False
    assert len(result["citations"]) == 1
    assert result["citations"][0]["index"] == 1


def test_evidence_dedup_keeps_same_text_from_different_videos(workspace) -> None:
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    os_id = workspace["dataset"]["os"]["video_id"]
    with workspace["app"].state.session_factory() as db:
        tcp_segment = db.get(
            TranscriptSegment, workspace["dataset"]["tcp"]["segment_ids"][0]
        )
        os_segment = db.get(
            TranscriptSegment, workspace["dataset"]["os"]["segment_ids"][0]
        )
        assert tcp_segment is not None and os_segment is not None
        text = tcp_segment.normalized_text
        os_segment.raw_text = tcp_segment.raw_text
        os_segment.normalized_text = text
        db.commit()

    with workspace["app"].state.session_factory() as db:
        pack = build_evidence_pack(
            db,
            owner_id=workspace["user"].id,
            question="网络拥塞 发送方",
            video_ids=[tcp_id, os_id],
        )
    matching = [
        item for item in pack if item.start_seconds == 0 and item.text == text
    ]
    assert {item.video_id for item in matching} == {tcp_id, os_id}


def test_empty_kb_refuses_without_calling_model(workspace) -> None:
    empty_kb = create_kb(workspace["client"], workspace["csrf"], "空知识库")
    with workspace["app"].state.session_factory() as db:
        client = FakeQaClient()
        result = run_qa(
            db,
            workspace["app"].state.settings,
            owner_id=workspace["user"].id,
            scope_type="kb",
            scope_ids=[empty_kb],
            question="什么是 cwnd？",
            client=client,
        )
    assert result["refused"] is True
    assert result["evidence_count"] == 0
    assert result["citations"] == []
    assert result["answer"] == "已检索到的资料不足以回答这个问题"
    assert client.calls == 0


def test_out_of_scope_question_refuses_without_calling_model(workspace) -> None:
    with workspace["app"].state.session_factory() as db:
        client = FakeQaClient()
        result = run_qa(
            db,
            workspace["app"].state.settings,
            owner_id=workspace["user"].id,
            scope_type="kb",
            scope_ids=[workspace["kb_id"]],
            question="法国大革命发生在哪一年？",
            client=client,
        )
    assert result["refused"] is True
    assert result["citations"] == []
    assert result["evidence_count"] > 0
    assert result["answer"].startswith("已检索到的资料不足以回答这个问题")
    assert result["suggested_topics"]
    assert client.calls == 0


def test_question_too_long_is_rejected(workspace) -> None:
    response = ask_api(
        workspace["client"],
        workspace["csrf"],
        workspace["kb_id"],
        "问" * 501,
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "QUESTION_TOO_LONG"


def test_thread_reuse_and_scope_mismatch(workspace) -> None:
    client = workspace["client"]
    first = ask_api(
        client, workspace["csrf"], workspace["kb_id"], "什么是拥塞窗口 cwnd？"
    )
    thread_id = first.json()["data"]["thread_id"]
    second = ask_api(
        client,
        workspace["csrf"],
        workspace["kb_id"],
        "慢启动阶段窗口如何增长？",
        thread_id=thread_id,
    )
    assert second.status_code == 200
    assert second.json()["data"]["thread_id"] == thread_id
    with workspace["app"].state.session_factory() as db:
        messages = db.scalars(
            select(QaMessage).where(QaMessage.thread_id == thread_id)
        ).all()
        assert len(messages) == 4

    other_kb = create_kb(client, workspace["csrf"], "另一个库")
    mismatch = ask_api(
        client,
        workspace["csrf"],
        other_kb,
        "什么是 cwnd？",
        thread_id=thread_id,
    )
    assert mismatch.status_code == 400
    assert mismatch.json()["error"]["code"] == "SCOPE_INVALID"


def test_thread_cross_owner_is_hidden(workspace, make_user) -> None:
    first = ask_api(
        workspace["client"],
        workspace["csrf"],
        workspace["kb_id"],
        "什么是拥塞窗口 cwnd？",
    )
    thread_id = first.json()["data"]["thread_id"]
    make_user("bob")
    bob = workspace["client"].__class__(workspace["client"].app)
    with bob:
        bob_csrf = login(bob, "bob")
        bob_kb = create_kb(bob, bob_csrf, "bob 的库")
        response = ask_api(bob, bob_csrf, bob_kb, "什么是 cwnd？", thread_id=thread_id)
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "THREAD_NOT_FOUND"


def test_qa_eval_dataset(workspace) -> None:
    payload = json.loads(QA_EVAL.read_text(encoding="utf-8"))
    cases = payload["cases"]
    assert len(cases) >= 30
    assert sum(1 for case in cases if case["expect"] == "answered") >= 20
    assert sum(1 for case in cases if case["expect"] == "refused") >= 10

    answered = 0
    refused_out = 0
    invalid_citations = 0
    scope_videos = {
        workspace["dataset"]["tcp"]["video_id"],
        workspace["dataset"]["os"]["video_id"],
    }
    for case in cases:
        scope_ids = [
            workspace["kb_id"] if item == "__KB__" else item
            for item in case["scope"]["ids"]
        ]
        with workspace["app"].state.session_factory() as db:
            result = run_qa(
                db,
                workspace["app"].state.settings,
                owner_id=workspace["user"].id,
                scope_type=case["scope"]["type"],
                scope_ids=scope_ids,
                question=case["question"],
            )
        if case["expect"] == "answered":
            assert result["refused"] is False, case["question"]
            assert result["citations"], case["question"]
            answered += 1
            with workspace["app"].state.session_factory() as db:
                for citation in result["citations"]:
                    segment = db.get(TranscriptSegment, citation["segment_id"])
                    if (
                        segment is None
                        or segment.start_seconds != citation["start_seconds"]
                        or segment.end_seconds != citation["end_seconds"]
                        or citation["video_id"] not in scope_videos
                    ):
                        invalid_citations += 1
        else:
            assert result["refused"] is True, case["question"]
            assert result["citations"] == [], case["question"]
            refused_out += 1

    assert answered == 20
    assert refused_out >= 8
    assert invalid_citations == 0
