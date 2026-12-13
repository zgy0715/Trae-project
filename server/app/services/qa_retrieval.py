"""从指定用户、指定视频的最新字幕取证据；卡片只补充检索提示。"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Analysis, CardEvidence, KnowledgeBase, KnowledgeBaseVideo, KnowledgeCard, SubtitleTrack, TranscriptSegment, Video

EVIDENCE_LIMIT = 40
EVIDENCE_CHAR_LIMIT = 30_000
_STOP = {"什么", "么是", "是什", "如何", "为何", "为什么", "为什", "怎么", "样的", "哪些", "这个", "那个", "里面", "是否", "一下", "有什", "什么是"}
_OVERVIEWS = {
    "这个视频的核心结论是什么", "里面提到了哪些关键概念", "有没有容易被忽略的坑",
    "总结一下", "总结", "概括一下", "这个视频讲了什么", "这些视频讲了什么",
    "总结这个视频", "总结这些视频", "总结这个知识库", "总结当前知识库",
}
# 概览型问题本来就该由模型汇总多条字幕，不要求问题词逐字出现在证据里。
_OVERVIEW_INTENT = re.compile(
    r"(核心|主题|总结|概括|概览|讲了什么|主要内容|关键概念|关键点|整体结构|知识框架)"
)


def normalized(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def question_tokens(question: str) -> list[str]:
    text = normalized(question)
    tokens = re.findall(r"[a-z0-9][a-z0-9+#._-]{1,}", text)
    for chunk in re.sub(r"[^\u4e00-\u9fff]", " ", text).split():
        tokens.extend(chunk[index:index + 2] for index in range(max(1, len(chunk) - 1)))
    return list(dict.fromkeys(token for token in tokens if token not in _STOP))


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
    kb_ids: list[str] | None = None
    _score: int = 0

    def kb_ids_or_empty(self) -> list[str]:
        return list(self.kb_ids or [])


def question_relevant(question: str, pack: list[EvidenceItem]) -> bool:
    if not pack:
        return False
    clean = re.sub(r"[\s？?。！!]", "", question)
    if clean in _OVERVIEWS or _OVERVIEW_INTENT.search(clean):
        return True
    # 相关性依据实际字幕；生成的卡片内容不能让资料外的问题凭空变得可答。
    haystack = normalized(" ".join(item.text for item in pack))
    topic = re.sub(r"[\s？?。！!]", "", normalized(question))
    if len(topic) >= 2 and topic in haystack:
        return True
    matches = [token for token in question_tokens(question) if token in haystack]
    return any(re.search(r"[a-z]", token) for token in matches) or len(set(matches)) >= 2


def _hints(db: Session, owner_id: str, track_ids: list[str]) -> dict[str, tuple[str, list[str]]]:
    rows = db.execute(
        select(CardEvidence, KnowledgeCard, Analysis)
        .join(KnowledgeCard, KnowledgeCard.id == CardEvidence.card_id)
        .join(Analysis, Analysis.id == KnowledgeCard.analysis_id)
        .where(
            CardEvidence.owner_id == owner_id, KnowledgeCard.owner_id == owner_id,
            Analysis.owner_id == owner_id, Analysis.status == "published",
            Analysis.subtitle_track_id.in_(track_ids), KnowledgeCard.status != "hidden",
        ).order_by(KnowledgeCard.card_index.asc())
    ).all()
    hints: dict[str, tuple[str, list[str]]] = {}
    for evidence, card, analysis in rows:
        try:
            terms = (json.loads(analysis.summary_json).get("quick") or {}).get("key_terms") or []
        except (ValueError, AttributeError):
            terms = []
        hints.setdefault(evidence.segment_id, (card.title, [term for term in terms if isinstance(term, str)]))
    return hints


def _balanced(items: list[EvidenceItem], kb_map: dict[str, list[str]] | None) -> list[EvidenceItem]:
    if not kb_map:
        return items[:EVIDENCE_LIMIT]
    scopes = list(dict.fromkeys(kb for ids in kb_map.values() for kb in ids))
    sides = [[item for item in items if scope in item.kb_ids_or_empty()] for scope in scopes]
    chosen: list[EvidenceItem] = []
    used: set[str] = set()
    # 每侧独立排序后交替取证据，共享视频只入包一次。
    while len(chosen) < EVIDENCE_LIMIT:
        progress = False
        for side in sides:
            while side and side[0].segment_id in used:
                side.pop(0)
            if side and len(chosen) < EVIDENCE_LIMIT:
                item = side.pop(0)
                chosen.append(item)
                used.add(item.segment_id)
                progress = True
        if not progress:
            break
    return chosen


def _overview(items: list[EvidenceItem]) -> list[EvidenceItem]:
    videos = list(dict.fromkeys(item.video_id for item in items))
    groups: list[list[EvidenceItem]] = []
    quota = max(1, EVIDENCE_LIMIT // max(1, len(videos)))
    for video in videos:
        timeline = sorted((item for item in items if item.video_id == video), key=lambda item: item.start_seconds)
        count = min(len(timeline), quota)
        picked = [timeline[round(index * (len(timeline) - 1) / max(1, count - 1))] for index in range(count)]
        groups.append(picked)
    ordered = [group[index] for index in range(quota) for group in groups if index < len(group)]
    seen = {item.segment_id for item in ordered}
    return ordered + [item for item in items if item.segment_id not in seen]


def build_evidence_pack(
    db: Session, *, owner_id: str, question: str, video_ids: list[str],
    kb_id: str | None = None, kb_map: dict[str, list[str]] | None = None,
) -> list[EvidenceItem]:
    if not video_ids:
        return []
    requested_scopes = {kb_id} if kb_id else {
        kb for ids in (kb_map or {}).values() for kb in ids
    }
    scope_members: dict[str, list[str]] = {}
    if requested_scopes:
        members = db.execute(
            select(KnowledgeBaseVideo.video_id, KnowledgeBaseVideo.kb_id)
            .join(KnowledgeBase, KnowledgeBase.id == KnowledgeBaseVideo.kb_id)
            .where(KnowledgeBaseVideo.owner_id == owner_id, KnowledgeBase.owner_id == owner_id,
                KnowledgeBaseVideo.kb_id.in_(requested_scopes), KnowledgeBaseVideo.video_id.in_(video_ids))
        ).all()
        for video_id, scope_id in members:
            scope_members.setdefault(video_id, []).append(scope_id)
        video_ids = [video_id for video_id in video_ids if video_id in scope_members]
        if not video_ids:
            return []
        if kb_map is not None:
            kb_map = {video_id: [kb for kb in ids if kb in scope_members.get(video_id, [])]
                for video_id, ids in kb_map.items()}
    latest = (
        select(SubtitleTrack.id)
        .where(SubtitleTrack.owner_id == owner_id, SubtitleTrack.video_id == Video.id)
        .order_by(SubtitleTrack.created_at.desc(), SubtitleTrack.id.desc())
        .limit(1).correlate(Video).scalar_subquery()
    )
    rows = db.execute(
        select(TranscriptSegment, Video)
        .join(SubtitleTrack, SubtitleTrack.id == TranscriptSegment.track_id)
        .join(Video, Video.id == SubtitleTrack.video_id)
        .where(
            Video.id.in_(video_ids), Video.owner_id == owner_id,
            SubtitleTrack.owner_id == owner_id, TranscriptSegment.owner_id == owner_id,
            TranscriptSegment.track_id == latest,
        ).order_by(Video.id.asc(), TranscriptSegment.segment_index.asc())
    ).all()
    hints = _hints(db, owner_id, list({segment.track_id for segment, _ in rows})) if rows else {}
    memberships: dict[str, list[str]] = {}
    if kb_map is None and kb_id is None:
        for row in db.scalars(select(KnowledgeBaseVideo).where(
            KnowledgeBaseVideo.owner_id == owner_id, KnowledgeBaseVideo.video_id.in_(video_ids)
        ).order_by(KnowledgeBaseVideo.added_at.asc())).all():
            memberships.setdefault(row.video_id, []).append(row.kb_id)
    tokens = question_tokens(question)
    question_core = re.sub(r"[\s？?。！!]", "", question)
    seen: set[tuple[str, str, float]] = set()
    items: list[EvidenceItem] = []
    for segment, video in rows:
        key = (video.id, segment.normalized_text.strip(), segment.start_seconds)
        if key in seen:
            continue
        seen.add(key)
        title, concepts = hints.get(segment.id, ("", []))
        text = normalized(segment.normalized_text)
        title_text = normalized(title)
        concept_text = normalized(" ".join(concepts))
        score = sum(4 for token in tokens if token in text)
        score += sum(2 for token in tokens if token in title_text)
        score += sum(2 for token in tokens if token in concept_text)
        if question_core and question_core in text:
            score += 8
        owned = (kb_map.get(video.id, []) if kb_map is not None else
            [kb_id] if kb_id else memberships.get(video.id, [])[:1])
        items.append(EvidenceItem(
            index=0, segment_id=segment.id, video_id=video.id,
            kb_id=owned[0] if owned else None, kb_ids=list(owned),
            video_title=video.title, part_key=video.part_key,
            start_seconds=segment.start_seconds, end_seconds=segment.end_seconds,
            text=segment.normalized_text, card_title=title, concepts=concepts, _score=score,
        ))
    items.sort(key=lambda item: (-item._score, item.video_id, item.start_seconds, item.segment_id))
    if question_core in _OVERVIEWS or _OVERVIEW_INTENT.search(question_core):
        items = _overview(items)
    selected = _balanced(items, kb_map)
    # 只带完整原字幕片段；不因裁剪文本制造与引用原文不一致的证据。
    bounded: list[EvidenceItem] = []
    remaining = EVIDENCE_CHAR_LIMIT
    for item in selected:
        if len(item.text) <= remaining:
            bounded.append(item)
            remaining -= len(item.text)
    selected = bounded
    for index, item in enumerate(selected, 1):
        item.index = index
    return selected
