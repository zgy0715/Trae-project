"""有范围、有引用的问答：组织当前证据、历史上下文与持久化。"""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.config import Settings
from ..core.errors import ApiError
from ..models import Analysis, KnowledgeBase, LlmCall, QaMessage, QaThread, Video
from .auth import add_audit
from .knowledge import build_concepts, member_video_ids
from .llm import LlmError
from .qa_citations import validate_answer_citations
from .qa_context import load_context, retrieval_question
from .qa_retrieval import EvidenceItem, build_evidence_pack, question_relevant, question_tokens
from .qa_model import (
    DeepSeekQaClient, FakeQaClient, QaAnswer, QaClient, QaLlmError,
    REFUSED_ANSWER, QA_MAX_QUESTION, QA_MAX_TOKENS, QA_TEMPERATURE, QA_PROMPT_VERSION,
    LLM_PASSTHROUGH_MESSAGES, QA_GENERATION_FAILED_MESSAGE, build_qa_client,
)
from .user_llm import LlmConfigError, resolve_llm_config

def _scope_videos(
    db: Session, owner_id: str, scope_type: str, ids: list[str]
) -> tuple[list[KnowledgeBase], Video | None, list[str]]:
    """解析问答范围。

    返回 (范围内的知识库列表, 单视频范围时的视频, 范围内的视频 id 列表)。
    双库范围分别检索、合并证据包，引用仍标注各自所属知识库。
    """
    if scope_type == "video":
        if len(ids) != 1:
            raise ApiError(400, "SCOPE_INVALID", "视频问答必须且只能指定一个视频。")
        video = db.scalar(
            select(Video).where(Video.id == ids[0], Video.owner_id == owner_id)
        )
        if video is None:
            raise ApiError(400, "SCOPE_INVALID", "问答范围不属于当前用户。")
        return [], video, [video.id]
    if scope_type == "kb":
        if len(ids) != 1:
            raise ApiError(400, "SCOPE_INVALID", "单库问答必须且只能指定一个知识库。")
        kb = db.scalar(
            select(KnowledgeBase).where(
                KnowledgeBase.id == ids[0],
                KnowledgeBase.owner_id == owner_id,
            )
        )
        if kb is None:
            raise ApiError(400, "SCOPE_INVALID", "问答范围不属于当前用户。")
        return [kb], None, member_video_ids(db, kb.id)
    if scope_type == "kb_pair":
        if len(ids) != 2 or ids[0] == ids[1]:
            raise ApiError(400, "SCOPE_INVALID", "双库问答必须指定两个不同的知识库。")
        kbs = list(
            db.scalars(
                select(KnowledgeBase).where(
                    KnowledgeBase.id.in_(ids),
                    KnowledgeBase.owner_id == owner_id,
                )
            ).all()
        )
        if len(kbs) != 2:
            raise ApiError(400, "SCOPE_INVALID", "问答范围不属于当前用户。")
        # 保持请求顺序，引用归属与 UI 选择顺序一致。
        ordered = sorted(kbs, key=lambda item: ids.index(item.id))
        video_ids: list[str] = []
        for kb in ordered:
            for video_id in member_video_ids(db, kb.id):
                if video_id not in video_ids:
                    video_ids.append(video_id)
        return ordered, None, video_ids
    raise ApiError(
        400,
        "SCOPE_INVALID",
        "本轮支持当前视频、单个知识库或两个知识库范围。",
    )


def _scope_topics(
    db: Session,
    kbs: list[KnowledgeBase],
    video: Video | None,
    owner_id: str,
) -> list[str]:
    if kbs:
        names: list[str] = []
        for kb in kbs:
            for concept in build_concepts(db, kb):
                if concept["name"] not in names:
                    names.append(concept["name"])
        return names[:5]
    if video is not None:
        analysis = db.scalar(
            select(Analysis).where(
                Analysis.owner_id == owner_id,
                Analysis.video_id == video.id,
                Analysis.status == "published",
            )
        )
        if analysis is None:
            return []
        try:
            summary = json.loads(analysis.summary_json or "{}")
        except json.JSONDecodeError:
            return []
        terms = (summary.get("quick") or {}).get("key_terms") or []
        if not isinstance(terms, list):
            return []
        result = []
        for term in terms:
            if isinstance(term, str) and term.strip() and term not in result:
                result.append(term.strip())
        return result[:5]
    return []


def _refusal_answer(topics: list[str]) -> str:
    if topics:
        return (
            f"{REFUSED_ANSWER}。当前资料主要涉及：{'、'.join(topics[:5])}。"
            "可以换个问法，或换一个知识库。"
        )
    return REFUSED_ANSWER


def _record_qa_llm_call(
    db: Session,
    *,
    owner_id: str,
    thread_id: str,
    model: str,
    payload: dict[str, Any],
    evidence_count: int,
) -> None:
    """写一条问答模型调用审计；成功与失败共用，避免失败调用没有任何记录。"""
    db.add(
        LlmCall(
            owner_id=owner_id,
            job_id=None,
            qa_thread_id=thread_id,
            purpose="qa",
            model=model,
            prompt_version=payload.get("prompt_version") or QA_PROMPT_VERSION,
            prompt_hash=payload.get("prompt_hash") or "",
            params_json=json.dumps(
                {
                    "max_tokens": QA_MAX_TOKENS,
                    "temperature": QA_TEMPERATURE,
                    "evidence_count": evidence_count,
                    "error_code": payload.get("error_code"),
                },
                ensure_ascii=False,
            ),
            raw_response=payload.get("raw_response") or "",
            parse_attempts=int(payload.get("parse_attempts") or 1),
            prompt_tokens=payload.get("prompt_tokens"),
            completion_tokens=payload.get("completion_tokens"),
            latency_ms=payload.get("latency_ms"),
        )
    )
    db.flush()


def run_qa(
    db: Session,
    settings: Settings,
    *,
    owner_id: str,
    scope_type: str,
    scope_ids: list[str],
    question: str,
    thread_id: str | None = None,
    client: QaClient | None = None,
) -> dict[str, Any]:
    clean_question = (question or "").strip()
    if not clean_question:
        raise ApiError(400, "QUESTION_REQUIRED", "问题不能为空。")
    if len(clean_question) > QA_MAX_QUESTION:
        raise ApiError(400, "QUESTION_TOO_LONG", "问题不能超过 500 字。")

    kbs, video, video_ids = _scope_videos(db, owner_id, scope_type, scope_ids)
    if thread_id:
        thread = db.scalar(
            select(QaThread).where(
                QaThread.id == thread_id,
                QaThread.owner_id == owner_id,
            )
        )
        if thread is None:
            raise ApiError(404, "THREAD_NOT_FOUND", "问答会话不存在。")
        try:
            stored_scope = json.loads(thread.scope_ids or "[]")
        except json.JSONDecodeError:
            stored_scope = []
        if thread.scope_type != scope_type or stored_scope != scope_ids:
            raise ApiError(400, "SCOPE_INVALID", "会话范围与本次请求不一致。")
    else:
        thread = QaThread(
            owner_id=owner_id,
            scope_type=scope_type,
            scope_ids=json.dumps(scope_ids, ensure_ascii=False),
        )
        db.add(thread)
        db.flush()

    history = load_context(db, owner_id, thread.id)
    search_question = retrieval_question(clean_question, history)

    db.add(
        QaMessage(
            thread_id=thread.id,
            role="user",
            content=clean_question,
            citations="[]",
            evidence_segment_ids="[]",
        )
    )
    db.flush()

    # 双库分别保留取证预算，并完整标记共享视频的归属。
    kb_map: dict[str, list[str]] | None = None
    if len(kbs) > 1:
        # 一个视频可以同时属于两个库；这里保留全部归属，避免引用只显示第一个库。
        kb_map = {}
        for kb in kbs:
            for video_id in member_video_ids(db, kb.id):
                kb_map.setdefault(video_id, []).append(kb.id)
    pack = build_evidence_pack(
        db,
        owner_id=owner_id,
        question=search_question,
        video_ids=video_ids,
        kb_id=kbs[0].id if len(kbs) == 1 else None,
        kb_map=kb_map,
    )
    topics = _scope_topics(db, kbs, video, owner_id)
    # 先保存提问并结束事务；等待外部模型时不能占着 SQLite 的唯一写锁。
    db.commit()
    refused = False
    answer_text = ""
    citations: list[dict[str, Any]] = []
    model: str | None = None
    if not pack:
        refused = True
        answer_text = _refusal_answer(topics)
    elif not question_relevant(search_question, pack):
        refused = True
        answer_text = _refusal_answer(topics)
    else:
        try:
            model_config = resolve_llm_config(db, settings, owner_id)
        except LlmConfigError as exc:
            raise ApiError(503, exc.code, exc.detail) from exc
        qa_client = build_qa_client(settings, client, config=model_config)
        try:
            generated = qa_client.answer(
                question=clean_question, pack=pack, topics=topics, history=history
            )
        except LlmError as exc:
            # 失败路径同样要留痕：模型已经返回过内容（或超时）也是审计事实。
            audit = getattr(exc, "audit", None)
            if audit is not None:
                _record_qa_llm_call(
                    db,
                    owner_id=owner_id,
                    thread_id=thread.id,
                    model=qa_client.model,
                    payload=audit,
                    evidence_count=len(pack),
                )
                # 失败也要提交，否则审计行会随请求回滚而消失。
                add_audit(
                    db,
                    owner_id,
                    "qa.failed",
                    "qa_thread",
                    thread.id,
                    {"code": exc.code, "evidence_count": len(pack)},
                )
                db.commit()
            raise ApiError(
                503,
                exc.code if exc.code in LLM_PASSTHROUGH_MESSAGES else "QA_GENERATION_FAILED",
                LLM_PASSTHROUGH_MESSAGES.get(exc.code, QA_GENERATION_FAILED_MESSAGE),
            ) from exc
        model = generated.model
        if generated.raw_response is not None:
            _record_qa_llm_call(
                db,
                owner_id=owner_id,
                thread_id=thread.id,
                model=generated.model,
                payload={
                    "raw_response": generated.raw_response,
                    "prompt_hash": generated.prompt_hash or "",
                    "prompt_version": generated.prompt_version or QA_PROMPT_VERSION,
                    "parse_attempts": generated.parse_attempts,
                    "prompt_tokens": generated.prompt_tokens,
                    "completion_tokens": generated.completion_tokens,
                    "latency_ms": generated.latency_ms,
                    "error_code": None,
                },
                evidence_count=len(pack),
            )
        validated = validate_answer_citations(
            db,
            answer=generated.answer,
            owner_id=owner_id,
            pack=pack,
            raw_citations=generated.citations,
            scope_video_ids=set(video_ids),
            scope_kb_ids={kb.id for kb in kbs},
        )
        if validated.citations:
            citations = validated.citations
            answer_text = validated.answer
        else:
            refused = True
            answer_text = _refusal_answer(topics)

    if refused:
        citations = []
    assistant = QaMessage(
        thread_id=thread.id,
        role="assistant",
        content=answer_text,
        citations=json.dumps(citations, ensure_ascii=False),
        evidence_segment_ids=json.dumps(
            [citation["segment_id"] for citation in citations], ensure_ascii=False
        ),
        model=model if not refused else None,
    )
    db.add(assistant)
    add_audit(
        db,
        owner_id,
        "qa.asked",
        "qa_thread",
        thread.id,
        {
            "scope_type": scope_type,
            "evidence_count": len(pack),
            "citation_count": len(citations),
            "refused": refused,
        },
    )
    db.commit()

    return {
        "thread_id": thread.id,
        "answer": answer_text,
        "citations": citations,
        "evidence_count": len(pack),
        "refused": refused,
        "suggested_topics": [] if not refused else topics[:5],
    }
