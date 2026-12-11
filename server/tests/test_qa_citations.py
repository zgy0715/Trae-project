"""回答正文与引用必须一致，异常模型输出不能成为成功回答。"""

import pytest

from app.services.qa import QaAnswer
from test_qa import run_direct


@pytest.mark.parametrize(
    ("answer", "citations"),
    [
        ("有依据 [1]，另一个断言 [999]。", [{"index": 1}, {"index": 999}]),
        ("正文引用了另一条 [2]。", [{"index": 1}]),
        ("没有在正文标出依据。", [{"index": 1}]),
        ("布尔值不能充当证据编号 [1]。", [{"index": True}]),
        ("布尔值不能充当证据编号 [1]。", [True]),
    ],
)
def test_untraceable_answer_is_not_published(qa_workspace, answer, citations):
    result = run_direct(
        qa_workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(answer=answer, citations=citations, model="fake"),
    )
    assert result["refused"] is True
    assert result["citations"] == []
    assert result["answer"].startswith("已检索到的资料不足以回答这个问题")
    history = qa_workspace["client"].get(
        f"/api/v1/qa/threads/{result['thread_id']}"
    ).json()["data"]["messages"]
    assert history[-1]["content"] == result["answer"]
    assert history[-1]["citations"] == []


def test_valid_answer_renumbers_references_in_body_order(qa_workspace):
    result = run_direct(
        qa_workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(
            answer="先解释第二条 [2]，再补充第一条 [1]，第二条仍适用 [2]。",
            citations=[{"index": 1}, {"index": 2}, {"index": 3}],
            model="fake",
        ),
    )
    assert result["refused"] is False
    assert [item["index"] for item in result["citations"]] == [1, 2]
    assert result["answer"] == "先解释第二条 [1]，再补充第一条 [2]，第二条仍适用 [1]。"
    assert result["answer"].count("[3]") == 0


def test_invalid_reference_drops_only_its_sentence(qa_workspace):
    result = run_direct(
        qa_workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(
            answer="拥塞窗口由发送端维护 [1]。这句没有依据 [99]。慢启动每 RTT 翻倍 [2]。",
            citations=[{"index": 1}, {"index": 2}],
            model="fake",
        ),
    )
    assert result["refused"] is False
    assert result["answer"] == "拥塞窗口由发送端维护 [1]。慢启动每 RTT 翻倍 [2]。"
    assert [item["index"] for item in result["citations"]] == [1, 2]


def test_sentence_mixing_valid_and_invalid_reference_is_dropped(qa_workspace):
    result = run_direct(
        qa_workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(
            answer="同一句里混了无效编号 [1][99]。",
            citations=[{"index": 1}],
            model="fake",
        ),
    )
    assert result["refused"] is True
    assert result["citations"] == []


def test_unused_invalid_reference_cannot_invalidate_supported_body(qa_workspace):
    result = run_direct(
        qa_workspace,
        "什么是拥塞窗口 cwnd？",
        override=QaAnswer(
            answer="这个解释来自字幕 [1]。",
            citations=[{"index": 1}, {"index": 999}],
            model="fake",
        ),
    )
    assert result["refused"] is False
    assert [item["index"] for item in result["citations"]] == [1]
