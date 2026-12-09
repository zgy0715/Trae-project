"""有范围、有引用的问答：证据包、相关性与引用二次校验。"""

from __future__ import annotations

import json
import re
import time
import unicodedata
from dataclasses import dataclass
from hashlib import sha256
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.config import Settings
from ..core.errors import ApiError
from ..models import (
    Analysis,
    CardEvidence,
    KnowledgeBase,
    KnowledgeBaseVideo,
    KnowledgeCard,
    LlmCall,
    QaMessage,
    QaThread,
    SubtitleTrack,
    TranscriptSegment,
    Video,
)
from .auth import add_audit
from .knowledge import (
    build_concepts,
    member_video_ids,
    normalize_concept,
)
from .llm import DeepSeekClient, LlmError

REFUSED_ANSWER = "已检索到的资料不足以回答这个问题"
QA_MAX_QUESTION = 500
EVIDENCE_LIMIT = 40
QA_PROMPT_VERSION = "qa-v2"
QA_MAX_TOKENS = 900
# 抽取式问答要可复现：同一问题与证据应给出同一答案，评估结论才可比较。
QA_TEMPERATURE = 0.0

# 模型通道的失败原样透传给前端，避免全部被折叠成 QA_GENERATION_FAILED。
LLM_PASSTHROUGH_MESSAGES: dict[str, str] = {
    "LLM_TIMEOUT": "模型响应超时，请稍后重试。",
    "LLM_UNREACHABLE": "无法连接模型服务，请稍后重试。",
    "LLM_RATE_LIMITED": "模型服务限流，请稍后再试。",
    "LLM_UNAVAILABLE": "模型服务暂时不可用，请稍后重试。",
    "LLM_AUTH_FAILED": "服务端模型密钥无效，请联系管理员。",
    "LLM_INSUFFICIENT_BALANCE": "模型账户余额不足，请联系管理员充值。",
    "LLM_REQUEST_REJECTED": "模型服务拒绝了本次请求，请联系管理员检查模型配置。",
}
QA_GENERATION_FAILED_MESSAGE = "模型暂时无法生成回答，请稍后重试。"


@dataclass
class EvidenceItem:
    index: int
    segment_id: str
    video_id: str
    kb_id: str | None
    video_title: str
    part_key: str
    start_seconds: float
    end_seconds: float
    text: str
    card_title: str
    concepts: list[str]
    # 该视频所属的全部范围内知识库；双库问答中同一视频可能同时属于两库。
    kb_ids: list[str] | None = None
    _score: int = 0

    def kb_ids_or_empty(self) -> list[str]:
        return list(self.kb_ids or [])


@dataclass
class QaAnswer:
    answer: str
    citations: list[Any]
    model: str
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    # 审计字段：仅真实模型通道填充，fake 通道留空。
    raw_response: str | None = None
    prompt_hash: str | None = None
    prompt_version: str | None = None
    parse_attempts: int = 1
    latency_ms: int | None = None
    error_code: str | None = None


class QaClient(Protocol):
    model: str

    def answer(
        self,
        *,
        question: str,
        pack: list[EvidenceItem],
        topics: list[str],
    ) -> QaAnswer: ...


class FakeQaClient:
    """测试与本地 fake 通道：只引用证据包前两条，不联网。"""

    model = "fake"

    def __init__(self, override: QaAnswer | None = None) -> None:
        self.override = override
        self.calls = 0

    def answer(
        self,
        *,
        question: str,
        pack: list[EvidenceItem],
        topics: list[str],
    ) -> QaAnswer:
        self.calls += 1
        if self.override is not None:
            return self.override
        chosen = pack[:2]
        if not chosen:
            return QaAnswer(answer="", citations=[], model=self.model)
        markers = "".join(f"[{item.index}]" for item in chosen)
        answer = f"根据字幕证据，{markers} 可以回答这个问题。"
        citations = [{"index": item.index} for item in chosen]
        return QaAnswer(answer=answer, citations=citations, model=self.model)


QA_SYSTEM = (
    "你是中文视频内容助手。只能依据用户提供的证据片段回答，"
    "不得补充证据以外的知识。回答中用 [序号] 标注引用。"
    "只要证据中存在与问题相关的陈述，就必须基于这些陈述作答；"
    "证据只覆盖问题的一部分时，就回答证据覆盖到的部分，不要因此拒答。"
    "只有证据完全没有涉及问题时，answer 才写“已检索到的资料不足以回答这个问题”，"
    "citations 为空。"
    "只输出一个合法 JSON 对象，不要 markdown 代码块，不要解释。"
)


def build_qa_user_prompt(question: str, pack: list[EvidenceItem]) -> str:
    lines = []
    for item in pack:
        concepts = "、".join(item.concepts[:4])
        lines.append(
            f"[{item.index}] 视频《{item.video_title}》第 {item.part_key} P "
            f"{item.start_seconds:.1f}-{item.end_seconds:.1f}s"
            f"{f'（概念：{concepts}）' if concepts else ''}\n{item.text}"
        )
    evidence = "\n\n".join(lines)
    return (
        f"【问题】\n{question}\n\n【证据】\n{evidence}\n\n"
        "输出 JSON：{\"answer\":\"回答正文，含 [序号] 引用\","
        "\"citations\":[{\"index\":1}]}。"
        "citations 只填证据序号；资料不足时 answer 使用固定拒答句，citations 为空。"
    )


class QaLlmError(LlmError):
    """带审计信息的问答失败：即使最终失败，调用记录仍要能落库。"""

    def __init__(
        self,
        code: str,
        detail: str,
        *,
        audit: dict[str, Any],
    ) -> None:
        super().__init__(code, detail)
        self.audit = audit


class DeepSeekQaClient:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model = settings.llm_model
        self.client = DeepSeekClient(settings)

    def answer(
        self,
        *,
        question: str,
        pack: list[EvidenceItem],
        topics: list[str],
    ) -> QaAnswer:
        user = build_qa_user_prompt(question, pack)
        prompt_hash = sha256(f"{QA_SYSTEM}\n{user}".encode("utf-8")).hexdigest()
        parse_attempts = 1
        started = time.monotonic()
        # 两轮调用的原始响应与 token 都要保留并累加，不能只记最后一轮。
        raw_responses: list[str] = []
        prompt_tokens = 0
        completion_tokens = 0

        result = self.client.chat_json(
            system=QA_SYSTEM,
            user=user,
            purpose="qa",
            max_tokens=QA_MAX_TOKENS,
            temperature=QA_TEMPERATURE,
        )
        raw_responses.append(result.raw)
        prompt_tokens += result.prompt_tokens or 0
        completion_tokens += result.completion_tokens or 0

        payload: Any = None
        try:
            payload = json.loads(result.content)
        except ValueError as first_error:
            parse_attempts = 2
            repair_user = (
                "你上次的输出无法解析为 JSON。\n"
                f"上次输出：\n{result.content}\n解析错误：{first_error}\n"
                "请只输出修正后的合法 JSON 对象，保持 answer 与 citations 字段。"
            )
            repaired = self.client.chat_json(
                system=QA_SYSTEM,
                user=repair_user,
                purpose="repair",
                max_tokens=QA_MAX_TOKENS,
                temperature=QA_TEMPERATURE,
            )
            raw_responses.append(repaired.raw)
            prompt_tokens += repaired.prompt_tokens or 0
            completion_tokens += repaired.completion_tokens or 0
            # 修复轮的 prompt 与首次不同，哈希以实际送入的修复 prompt 为准。
            prompt_hash = sha256(
                f"{QA_SYSTEM}\n{repair_user}".encode("utf-8")
            ).hexdigest()
            try:
                payload = json.loads(repaired.content)
            except ValueError as second_error:
                raise QaLlmError(
                    "JSON_INVALID",
                    f"问答模型输出不是合法 JSON：{second_error}",
                    audit=self._audit(
                        raw_responses,
                        prompt_hash,
                        parse_attempts,
                        prompt_tokens,
                        completion_tokens,
                        started,
                        "JSON_INVALID",
                    ),
                ) from second_error

        base_audit = self._audit(
            raw_responses,
            prompt_hash,
            parse_attempts,
            prompt_tokens,
            completion_tokens,
            started,
            None,
        )
        if not isinstance(payload, dict):
            raise QaLlmError(
                "JSON_INVALID",
                "问答模型输出不是 JSON 对象。",
                audit={**base_audit, "error_code": "JSON_INVALID"},
            )
        answer = payload.get("answer")
        citations = payload.get("citations")
        if not isinstance(answer, str) or not answer.strip():
            raise QaLlmError(
                "JSON_INVALID",
                "问答模型缺少 answer。",
                audit={**base_audit, "error_code": "JSON_INVALID"},
            )
        if not isinstance(citations, list):
            citations = []
        return QaAnswer(
            answer=answer.strip(),
            citations=citations,
            model=self.model,
            **base_audit,
        )

    @staticmethod
    def _audit(
        raw_responses: list[str],
        prompt_hash: str,
        parse_attempts: int,
        prompt_tokens: int,
        completion_tokens: int,
        started: float,
        error_code: str | None,
    ) -> dict[str, Any]:
        return {
            # 多轮响应按顺序拼接，并用分隔符标明轮次，便于离线复现。
            "raw_response": "\n---\n".join(raw_responses),
            "prompt_hash": prompt_hash,
            "prompt_version": QA_PROMPT_VERSION,
            "parse_attempts": parse_attempts,
            "prompt_tokens": prompt_tokens or None,
            "completion_tokens": completion_tokens or None,
            "latency_ms": int((time.monotonic() - started) * 1000),
            "error_code": error_code,
        }


def build_qa_client(settings: Settings, override: QaClient | None = None) -> QaClient:
    if override is not None:
        return override
    if settings.llm_provider.strip().lower() == "fake":
        return FakeQaClient()
    if not settings.llm_configured:
        raise ApiError(
            503,
            "LLM_NOT_CONFIGURED",
            "未配置模型密钥，请在 server/.env 设置 DEEPSEEK_API_KEY",
        )
    return DeepSeekQaClient(settings)


def question_tokens(question: str) -> list[str]:
    text = unicodedata.normalize("NFKC", question or "").casefold()
    tokens = re.findall(r"[a-z0-9][a-z0-9+#._-]{1,}", text)
    han = re.sub(r"[^\u4e00-\u9fff]", " ", text)
    for chunk in han.split():
        if len(chunk) == 1:
            tokens.append(chunk)
            continue
        for index in range(len(chunk) - 1):
            tokens.append(chunk[index : index + 2])
    seen: set[str] = set()
    result = []
    for token in tokens:
        if token not in seen:
            seen.add(token)
            result.append(token)
    return result


def question_relevant(question: str, pack: list[EvidenceItem]) -> bool:
    tokens = question_tokens(question)
    if not tokens:
        return False
    haystack = normalize_concept(
        " ".join(
            f"{item.text} {item.card_title} {' '.join(item.concepts)}"
            for item in pack
        )
    )
    matches = [token for token in tokens if token in haystack]
    if any(re.search(r"[a-z]", token) for token in matches):
        return True
    return len(set(matches)) >= 2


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


def _first_kb_id(db: Session, owner_id: str, video_id: str) -> str | None:
    row = db.scalar(
        select(KnowledgeBaseVideo)
        .where(
            KnowledgeBaseVideo.video_id == video_id,
            KnowledgeBaseVideo.owner_id == owner_id,
        )
        .order_by(KnowledgeBaseVideo.added_at.asc())
        .limit(1)
    )
    return row.kb_id if row else None


def _card_concept_names(analysis: Analysis, card: KnowledgeCard) -> list[str]:
    try:
        summary = json.loads(analysis.summary_json or "{}")
    except json.JSONDecodeError:
        summary = {}
    terms = (summary.get("quick") or {}).get("key_terms") or []
    if not isinstance(terms, list):
        terms = []
    try:
        key_points = json.loads(card.key_points_json or "[]")
    except json.JSONDecodeError:
        key_points = []
    searchable = normalize_concept(
        " ".join(
            [card.title, card.explanation, " ".join(str(item) for item in key_points)]
        )
    )
    names = [
        term
        for term in terms
        if isinstance(term, str) and normalize_concept(term) and normalize_concept(term) in searchable
    ]
    return names or [card.title]


def build_evidence_pack(
    db: Session,
    *,
    owner_id: str,
    question: str,
    video_ids: list[str],
    kb_id: str | None = None,
    kb_map: dict[str, list[str]] | None = None,
) -> list[EvidenceItem]:
    """按范围检索证据包。

    `kb_id` 用于单库范围；`kb_map`（video_id → 所属库列表）用于双库范围，
    让每条证据仍能标出它属于哪些库，引用校验也据此判断越界。
    """
    if not video_ids:
        return []
    analyses = list(
        db.scalars(
            select(Analysis)
            .where(
                Analysis.owner_id == owner_id,
                Analysis.video_id.in_(video_ids),
                Analysis.status == "published",
            )
            .order_by(Analysis.published_at.desc())
        ).all()
    )
    if not analyses:
        return []
    videos = {
        video.id: video
        for video in db.scalars(
            select(Video).where(Video.id.in_([analysis.video_id for analysis in analyses]))
        ).all()
    }
    cards = list(
        db.scalars(
            select(KnowledgeCard)
            .where(
                KnowledgeCard.analysis_id.in_([analysis.id for analysis in analyses]),
                KnowledgeCard.owner_id == owner_id,
                KnowledgeCard.status != "hidden",
            )
            .order_by(KnowledgeCard.analysis_id.asc(), KnowledgeCard.card_index.asc())
        ).all()
    )
    if not cards:
        return []
    evidence_rows = db.execute(
        select(CardEvidence, TranscriptSegment)
        .join(TranscriptSegment, TranscriptSegment.id == CardEvidence.segment_id)
        .where(CardEvidence.card_id.in_([card.id for card in cards]))
        .order_by(TranscriptSegment.segment_index.asc())
    ).all()
    analysis_by_id = {analysis.id: analysis for analysis in analyses}
    grouped: dict[str, list[TranscriptSegment]] = {}
    for evidence, segment in evidence_rows:
        grouped.setdefault(evidence.card_id, []).append(segment)

    tokens = question_tokens(question)
    items: list[EvidenceItem] = []
    seen: set[tuple[str, str, float]] = set()
    for card in cards:
        analysis = analysis_by_id.get(card.analysis_id)
        video = videos.get(analysis.video_id) if analysis else None
        if analysis is None or video is None:
            continue
        concepts = _card_concept_names(analysis, card)
        for segment in grouped.get(card.id, []):
            # 只合并同一视频内的重复证据；不同视频即使在同一秒说了同一句话，也都必须保留。
            key = (video.id, segment.normalized_text.strip(), segment.start_seconds)
            if key in seen:
                continue
            seen.add(key)
            searchable = normalize_concept(
                f"{segment.normalized_text} {card.title} {' '.join(concepts)}"
            )
            score = sum(1 for token in tokens if token in searchable)
            if kb_map is not None:
                # 双库范围：保留该视频所属的全部库，而不是只归给第一个库。
                owned_kbs = kb_map.get(video.id) or []
                primary_kb = owned_kbs[0] if owned_kbs else None
            else:
                primary_kb = kb_id or _first_kb_id(db, owner_id, video.id)
                owned_kbs = [primary_kb] if primary_kb else []
            items.append(
                EvidenceItem(
                    index=0,
                    segment_id=segment.id,
                    video_id=video.id,
                    kb_id=primary_kb,
                    kb_ids=owned_kbs,
                    video_title=video.title,
                    part_key=video.part_key,
                    start_seconds=segment.start_seconds,
                    end_seconds=segment.end_seconds,
                    text=segment.normalized_text,
                    card_title=card.title,
                    concepts=concepts,
                    _score=score,
                )
            )
    items.sort(
        key=lambda item: (
            -item._score,
            item.video_id,
            item.start_seconds,
            item.segment_id,
        )
    )
    trimmed = items[:EVIDENCE_LIMIT]
    for index, item in enumerate(trimmed, start=1):
        item.index = index
    return trimmed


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
        return f"{REFUSED_ANSWER}当前资料涉及的主题：{'、'.join(topics[:5])}。"
    return REFUSED_ANSWER


def _validate_citations(
    db: Session,
    *,
    owner_id: str,
    pack: list[EvidenceItem],
    raw_citations: list[Any],
    scope_video_ids: set[str],
    scope_kb_ids: set[str],
) -> list[dict[str, Any]]:
    by_index = {item.index: item for item in pack}
    validated: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in raw_citations:
        if isinstance(raw, int):
            index = raw
            extra: dict[str, Any] = {}
        elif isinstance(raw, dict):
            index = raw.get("index")
            extra = raw
        else:
            continue
        item = by_index.get(index) if isinstance(index, int) else None
        if item is None:
            continue
        if item.video_id not in scope_video_ids:
            continue
        if scope_kb_ids and not (set(item.kb_ids or []) & scope_kb_ids):
            continue
        if extra.get("segment_id") not in (None, item.segment_id):
            continue
        if extra.get("video_id") not in (None, item.video_id):
            continue
        if extra.get("kb_id") not in (None, item.kb_id, *item.kb_ids_or_empty()):
            continue
        if extra.get("start_seconds") not in (None, item.start_seconds):
            continue
        if extra.get("end_seconds") not in (None, item.end_seconds):
            continue
        segment = db.get(TranscriptSegment, item.segment_id)
        if segment is None:
            continue
        if (
            segment.start_seconds != item.start_seconds
            or segment.end_seconds != item.end_seconds
        ):
            continue
        track = db.get(SubtitleTrack, segment.track_id)
        if (
            track is None
            or track.owner_id != owner_id
            or track.video_id != item.video_id
        ):
            continue
        if item.segment_id in seen:
            continue
        seen.add(item.segment_id)
        validated.append(
            {
                "index": item.index,
                "segment_id": item.segment_id,
                "video_id": item.video_id,
                "kb_id": item.kb_id,
                "kb_ids": item.kb_ids_or_empty(),
                "video_title": item.video_title,
                "part_key": item.part_key,
                "start_seconds": item.start_seconds,
                "end_seconds": item.end_seconds,
                "text": segment.normalized_text,
            }
        )
    return validated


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

    # 双库范围：每个视频归属到请求顺序中第一个包含它的库，引用据此标注来源库。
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
        question=clean_question,
        video_ids=video_ids,
        kb_id=kbs[0].id if len(kbs) == 1 else None,
        kb_map=kb_map,
    )
    topics = _scope_topics(db, kbs, video, owner_id)
    refused = False
    answer_text = ""
    citations: list[dict[str, Any]] = []
    model: str | None = None
    if not pack:
        refused = True
        answer_text = _refusal_answer(topics)
    elif not question_relevant(clean_question, pack):
        refused = True
        answer_text = _refusal_answer(topics)
    else:
        qa_client = build_qa_client(settings, client)
        try:
            generated = qa_client.answer(
                question=clean_question, pack=pack, topics=topics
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
        citations = _validate_citations(
            db,
            owner_id=owner_id,
            pack=pack,
            raw_citations=generated.citations,
            scope_video_ids=set(video_ids),
            scope_kb_ids={kb.id for kb in kbs},
        )
        if citations:
            answer_text = generated.answer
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
