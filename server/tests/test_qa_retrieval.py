"""问答直接覆盖字幕，并对两个知识库分别保留证据预算。"""

from hashlib import sha256

from app.models import CardEvidence, TranscriptSegment
from app.services.qa import FakeQaClient, build_evidence_pack, run_qa
from app.services.qa_retrieval import EvidenceItem, question_relevant
from conftest import web_headers
from test_qa import add_video, create_kb


def test_overview_question_can_reach_model_without_literal_match():
    pack = [
        EvidenceItem(
            index=1, segment_id="seg-1", video_id="video-1", kb_id="kb-1",
            video_title="示例视频", part_key="1", start_seconds=0, end_seconds=1,
            text="这段在讲虚化、通灵和忍者", card_title="", concepts=[],
        )
    ]
    assert question_relevant("这个知识库里最核心的几个主题是什么？", pack)
    assert not question_relevant("量子力学的波函数坍缩是什么？", pack)


def test_unreferenced_subtitle_can_answer_question(qa_workspace):
    ctx = qa_workspace
    os_video = ctx["dataset"]["os"]
    with ctx["app"].state.session_factory() as db:
        pack = build_evidence_pack(
            db, owner_id=ctx["user"].id, question="频繁切换花在保存和恢复现场的时间",
            video_ids=[os_video["video_id"]], kb_id=ctx["kb_id"],
        )
    assert os_video["segment_ids"][-1] in {item.segment_id for item in pack}


def test_saved_subtitles_can_be_asked_before_analysis(client, make_user):
    from test_analysis import create_video, upload_track
    from conftest import login

    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    upload_track(client, csrf, video_id)
    response = client.post("/api/v1/qa", json={
        "scope": {"type": "video", "ids": [video_id]}, "question": "第 3 段字幕说了什么？",
    }, headers=web_headers(csrf))
    assert response.status_code == 200
    assert response.json()["data"]["refused"] is False
    assert response.json()["data"]["citations"]


def test_pair_retrieves_both_sides_under_highly_imbalanced_scores(qa_workspace):
    ctx = qa_workspace
    left = create_kb(ctx["client"], ctx["csrf"], "左库")
    right = create_kb(ctx["client"], ctx["csrf"], "右库")
    add_video(ctx["client"], ctx["csrf"], left, ctx["dataset"]["tcp"]["video_id"])
    add_video(ctx["client"], ctx["csrf"], right, ctx["dataset"]["os"]["video_id"])
    with ctx["app"].state.session_factory() as db:
        for index in range(8, 68):
            segment = TranscriptSegment(
                owner_id=ctx["user"].id, track_id=ctx["dataset"]["tcp"]["track_id"],
                segment_index=index, source_block_index=index,
                start_seconds=index * 10., end_seconds=index * 10. + 10.,
                raw_text=f"cwnd 线程 资源分配 比较 {index}",
                normalized_text=f"cwnd 线程 资源分配 比较 {index}",
            )
            db.add(segment)
            db.flush()
            db.add(CardEvidence(owner_id=ctx["user"].id,
                card_id=ctx["dataset"]["tcp"]["card_ids"][0], segment_id=segment.id))
        db.commit()

        class Capture(FakeQaClient):
            def answer(self, *, question, pack, topics, **kwargs):
                self.pack = pack
                return super().answer(question=question, pack=pack, topics=topics, **kwargs)

        captured = Capture()
        result = run_qa(db, ctx["app"].state.settings, owner_id=ctx["user"].id,
            scope_type="kb_pair", scope_ids=[left, right],
            question="cwnd 和线程的资源分配有什么区别？", client=captured)
    assert not result["refused"]
    assert len(captured.pack) <= 40
    assert {item.kb_id for item in captured.pack} == {left, right}
    assert len({item.segment_id for item in captured.pack}) == len(captured.pack)


def test_latest_track_replaces_stale_subtitles_for_questions(qa_workspace):
    ctx = qa_workspace
    video = ctx["dataset"]["tcp"]["video_id"]
    response = ctx["client"].post(f"/api/v1/videos/{video}/transcripts", json={
        "source_type": "uploaded_srt", "track_hash": sha256(b"replacement").hexdigest(),
        "file_name": "new.srt", "segments": [{
            "segment_index": 0, "source_block_index": 0, "start_seconds": 1.,
            "end_seconds": 8., "raw_text": "现在只讨论光合作用和叶绿素。",
            "normalized_text": "现在只讨论光合作用和叶绿素。",
        }],
    }, headers=web_headers(ctx["csrf"]))
    assert response.status_code == 201
    newest = response.json()["data"]["segments"][0]["segment_id"]
    with ctx["app"].state.session_factory() as db:
        pack = build_evidence_pack(db, owner_id=ctx["user"].id,
            question="光合作用和叶绿素", video_ids=[video])
    assert [item.segment_id for item in pack] == [newest]


def test_full_transcript_retrieval_is_owner_and_kb_scoped(qa_workspace, make_user):
    from kb_helpers import seed_dataset

    ctx = qa_workspace
    other = make_user("bob")
    foreign = seed_dataset(ctx["app"], other.id)
    with ctx["app"].state.session_factory() as db:
        pack = build_evidence_pack(db, owner_id=ctx["user"].id,
            question="进程线程", video_ids=[foreign["os"]["video_id"]])
    assert pack == []


def test_default_overview_questions_reach_the_model(qa_workspace):
    ctx = qa_workspace
    for question in ("这个视频的核心结论是什么？", "里面提到了哪些关键概念？", "总结一下"):
        model = FakeQaClient()
        with ctx["app"].state.session_factory() as db:
            answer = run_qa(db, ctx["app"].state.settings, owner_id=ctx["user"].id,
                scope_type="kb", scope_ids=[ctx["kb_id"]], question=question, client=model)
        assert model.calls == 1, question
        assert answer["refused"] is False


def test_short_topic_question_can_use_subtitles(qa_workspace):
    ctx = qa_workspace
    model = FakeQaClient()
    with ctx["app"].state.session_factory() as db:
        answer = run_qa(db, ctx["app"].state.settings, owner_id=ctx["user"].id,
            scope_type="kb", scope_ids=[ctx["kb_id"]], question="进程？", client=model)
    assert model.calls == 1
    assert not answer["refused"]


def test_long_video_overview_samples_beyond_the_first_minute(qa_workspace):
    ctx = qa_workspace
    video = ctx["dataset"]["tcp"]
    with ctx["app"].state.session_factory() as db:
        for index in range(8, 508):
            db.add(TranscriptSegment(owner_id=ctx["user"].id, track_id=video["track_id"],
                segment_index=index, source_block_index=index,
                start_seconds=float(index * 10), end_seconds=float(index * 10 + 10),
                raw_text=f"第 {index} 个讲解片段。", normalized_text=f"第 {index} 个讲解片段。"))
        db.commit()
        pack = build_evidence_pack(db, owner_id=ctx["user"].id,
            question="总结这个视频", video_ids=[video["video_id"]])
    assert len(pack) <= 40
    assert any(item.start_seconds > 4500 for item in pack)


def test_explicit_kb_does_not_accept_video_outside_its_members(qa_workspace):
    ctx = qa_workspace
    empty = create_kb(ctx["client"], ctx["csrf"], "无成员库")
    with ctx["app"].state.session_factory() as db:
        pack = build_evidence_pack(db, owner_id=ctx["user"].id,
            question="进程线程", video_ids=[ctx["dataset"]["os"]["video_id"]], kb_id=empty)
    assert pack == []
