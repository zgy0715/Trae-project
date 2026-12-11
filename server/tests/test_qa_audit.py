"""问答模型调用审计：成功、修复与失败都要留痕。"""

from __future__ import annotations

import json

import pytest
from sqlalchemy import select

from app.models import LlmCall

from test_qa import FakeQaClient, QaAnswer, run_qa  # noqa: F401


# --- QA 调用审计 ----------------------------------------------------------


class AuditedClient:
    """模拟真实模型通道：返回带审计字段的回答。"""

    model = "fake-audited"

    def __init__(self, pack_index: int = 1) -> None:
        self.pack_index = pack_index

    def answer(self, *, question, pack, topics, history=()):
        return QaAnswer(
            answer=f"审计回答 [{self.pack_index}]",
            citations=[{"index": self.pack_index}],
            model=self.model,
            prompt_tokens=120,
            completion_tokens=45,
            raw_response='{"answer":"审计回答 [1]","citations":[{"index":1}]}',
            prompt_hash="a" * 64,
            prompt_version="qa-v1",
            parse_attempts=2,
            latency_ms=880,
        )


def test_real_channel_writes_llm_call_audit(qa_workspace) -> None:
    with qa_workspace["app"].state.session_factory() as db:
        result = run_qa(
            db,
            qa_workspace["app"].state.settings,
            owner_id=qa_workspace["user"].id,
            scope_type="kb",
            scope_ids=[qa_workspace["kb_id"]],
            question="什么是拥塞窗口 cwnd？",
            client=AuditedClient(),
        )
        thread_id = result["thread_id"]

        rows = db.scalars(
            select(LlmCall).where(LlmCall.qa_thread_id == thread_id)
        ).all()
        assert len(rows) == 1, "真实模型通道必须落一条审计"
        row = rows[0]
        assert row.job_id is None, "问答调用没有分析任务"
        assert row.purpose == "qa"
        assert row.model == "fake-audited"
        assert row.prompt_version == "qa-v1"
        assert len(row.prompt_hash) == 64
        assert row.raw_response.startswith('{"answer"')
        assert row.parse_attempts == 2
        assert row.prompt_tokens == 120
        assert row.completion_tokens == 45
        assert row.latency_ms == 880
        assert json.loads(row.params_json)["evidence_count"] > 0


def test_fake_channel_writes_no_llm_call(qa_workspace) -> None:
    with qa_workspace["app"].state.session_factory() as db:
        result = run_qa(
            db,
            qa_workspace["app"].state.settings,
            owner_id=qa_workspace["user"].id,
            scope_type="kb",
            scope_ids=[qa_workspace["kb_id"]],
            question="什么是拥塞窗口 cwnd？",
            client=FakeQaClient(),
        )
        rows = db.scalars(
            select(LlmCall).where(LlmCall.qa_thread_id == result["thread_id"])
        ).all()
        assert rows == [], "fake 通道不是真实模型调用，不应写入审计"


class _StubChatClient:
    """替换 DeepSeekClient.chat_json：按顺序返回预置响应，用于验证修复与失败路径。"""

    model = "deepseek-chat"

    def __init__(self, contents: list[str]) -> None:
        self.contents = list(contents)
        self.calls = 0

    def chat_json(self, *, system, user, purpose, max_tokens, temperature):
        from app.services.llm import ChatResult

        index = min(self.calls, len(self.contents) - 1)
        self.calls += 1
        return ChatResult(
            content=self.contents[index],
            prompt_tokens=100,
            completion_tokens=20,
            raw=f'{{"purpose":"{purpose}","round":{self.calls}}}',
        )


def _deepseek_qaclient(qa_workspace, contents: list[str]):
    from app.services.qa import DeepSeekQaClient

    client = DeepSeekQaClient(qa_workspace["app"].state.settings)
    client.client = _StubChatClient(contents)
    return client


def test_repair_round_accumulates_tokens_and_raw(qa_workspace) -> None:
    client = _deepseek_qaclient(
        qa_workspace,
        [
            "不是 JSON",
            '{"answer":"修复后的回答 [1]","citations":[{"index":1}]}',
        ],
    )
    with qa_workspace["app"].state.session_factory() as db:
        result = run_qa(
            db,
            qa_workspace["app"].state.settings,
            owner_id=qa_workspace["user"].id,
            scope_type="kb",
            scope_ids=[qa_workspace["kb_id"]],
            question="什么是拥塞窗口 cwnd？",
            client=client,
        )
        assert result["refused"] is False
        row = db.scalars(
            select(LlmCall).where(LlmCall.qa_thread_id == result["thread_id"])
        ).one()
        assert row.parse_attempts == 2
        assert row.prompt_tokens == 200, "两轮 prompt token 必须累加"
        assert row.completion_tokens == 40, "两轮 completion token 必须累加"
        assert "round\":1" in row.raw_response and "round\":2" in row.raw_response
        assert json.loads(row.params_json)["error_code"] is None


def test_failed_repair_still_writes_audit(qa_workspace) -> None:
    from app.core.errors import ApiError
    from app.services.qa import QaLlmError

    client = _deepseek_qaclient(qa_workspace, ["不是 JSON", "还不是 JSON"])
    with qa_workspace["app"].state.session_factory() as db:
        with pytest.raises(ApiError):
            run_qa(
                db,
                qa_workspace["app"].state.settings,
                owner_id=qa_workspace["user"].id,
                scope_type="kb",
                scope_ids=[qa_workspace["kb_id"]],
                question="什么是拥塞窗口 cwnd？",
                client=client,
            )

    with qa_workspace["app"].state.session_factory() as db:
        row = db.scalars(
            select(LlmCall).where(LlmCall.owner_id == qa_workspace["user"].id)
        ).one()
        assert row.parse_attempts == 2
        assert row.prompt_tokens == 200
        assert row.raw_response.count("round") == 2
        assert json.loads(row.params_json)["error_code"] == "JSON_INVALID"


def test_missing_answer_still_writes_audit(qa_workspace) -> None:
    from app.core.errors import ApiError

    client = _deepseek_qaclient(qa_workspace, ['{"citations":[]}'])
    with qa_workspace["app"].state.session_factory() as db:
        with pytest.raises(ApiError):
            run_qa(
                db,
                qa_workspace["app"].state.settings,
                owner_id=qa_workspace["user"].id,
                scope_type="kb",
                scope_ids=[qa_workspace["kb_id"]],
                question="什么是拥塞窗口 cwnd？",
                client=client,
            )
    with qa_workspace["app"].state.session_factory() as db:
        row = db.scalars(
            select(LlmCall).where(LlmCall.owner_id == qa_workspace["user"].id)
        ).one()
        assert json.loads(row.params_json)["error_code"] == "JSON_INVALID"
        assert row.raw_response
