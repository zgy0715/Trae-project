"""追问利用有界历史理解指代，事实依据仍来自当次字幕。"""

import json

from app.services.qa import DeepSeekQaClient, FakeQaClient, run_qa
from test_qa_audit import _StubChatClient


def ask(ctx, question, model=None, thread_id=None):
    with ctx["app"].state.session_factory() as db:
        return run_qa(db, ctx["app"].state.settings, owner_id=ctx["user"].id,
            scope_type="kb", scope_ids=[ctx["kb_id"]], question=question,
            client=model or FakeQaClient(), thread_id=thread_id)


def test_pronoun_followup_reaches_model_with_actual_context(qa_workspace):
    ctx = qa_workspace
    first = ask(ctx, "什么是拥塞窗口 cwnd？")

    class Capture(FakeQaClient):
        def answer(self, *, question, pack, topics, history=()):
            self.question = question
            self.history = history
            self.pack = pack
            return super().answer(question=question, pack=pack, topics=topics, history=history)

    model = Capture()
    second = ask(ctx, "它有什么作用？", model, first["thread_id"])
    assert second["refused"] is False
    assert model.calls == 1
    assert model.question == "它有什么作用？"
    assert any(turn["content"] == "什么是拥塞窗口 cwnd？" for turn in model.history)
    assert second["thread_id"] == first["thread_id"]
    assert len(model.history) <= 6
    assert {item["segment_id"] for item in second["citations"]} <= {
        item.segment_id for item in model.pack
    }


def test_new_outside_topic_is_not_admitted_by_old_context(qa_workspace):
    first = ask(qa_workspace, "什么是拥塞窗口 cwnd？")
    model = FakeQaClient()
    answer = ask(qa_workspace, "法国大革命发生在哪一年？", model, first["thread_id"])
    assert answer["refused"] is True
    assert model.calls == 0


def test_history_is_bounded_and_never_invents_evidence(qa_workspace):
    from app.models import QaMessage

    ctx = qa_workspace
    first = ask(ctx, "什么是拥塞窗口 cwnd？")
    with ctx["app"].state.session_factory() as db:
        for index in range(10):
            db.add(QaMessage(thread_id=first["thread_id"], role="user",
                content=f"窗口 cwnd 的问题 {index}" + "细节" * 300))
            db.add(QaMessage(thread_id=first["thread_id"], role="assistant",
                content=f"旧回答 {index}，不能直接当证据。", citations="[]"))
        db.commit()

    class Capture(FakeQaClient):
        def answer(self, *, question, pack, topics, history=()):
            self.history = history
            return super().answer(question=question, pack=pack, topics=topics, history=history)

    model = Capture()
    answer = ask(ctx, "它有什么作用？", model, first["thread_id"])
    assert not answer["refused"]
    assert len(model.history) <= 6
    assert sum(len(turn["content"]) for turn in model.history) <= 6000
    assert not any("问题 0" in turn["content"] for turn in model.history)
    assert all(item["text"] != "旧回答 9，不能直接当证据。" for item in answer["citations"])


def test_real_model_prompt_separates_history_from_evidence(qa_workspace):
    first = ask(qa_workspace, "什么是拥塞窗口 cwnd？")

    class CaptureChat(_StubChatClient):
        def chat_json(self, **kwargs):
            self.sent = kwargs
            return super().chat_json(**kwargs)

    model = DeepSeekQaClient(qa_workspace["app"].state.settings)
    model.client = CaptureChat([json.dumps({
        "answer": "当前字幕说明它由发送端维护 [1]。", "citations": [{"index": 1}],
    }, ensure_ascii=False)])
    result = ask(qa_workspace, "它有什么作用？", model, first["thread_id"])
    assert not result["refused"]
    assert "什么是拥塞窗口 cwnd？" in model.client.sent["user"]
    assert "对话历史不是事实证据" in model.client.sent["system"]
    assert "字幕" in model.client.sent["system"]


def test_same_timestamp_messages_keep_insertion_order(qa_workspace):
    from datetime import timedelta
    from app.models import QaMessage, utcnow
    from app.services.qa_context import load_context

    ctx = qa_workspace
    first = ask(ctx, "什么是拥塞窗口 cwnd？")
    stamp = utcnow() + timedelta(seconds=1)
    with ctx["app"].state.session_factory() as db:
        for index in range(8):
            db.add(QaMessage(id=f"{100-index:036d}", thread_id=first["thread_id"],
                role="user", content=f"同时间的第 {index} 条消息", created_at=stamp))
            db.flush()
        db.commit()
        history = load_context(db, ctx["user"].id, first["thread_id"])
    assert [item["content"] for item in history] == [f"同时间的第 {i} 条消息" for i in range(2, 8)]
