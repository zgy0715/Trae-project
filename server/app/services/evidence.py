"""证据校验：分析结果的发布闸门（docs/06 5.3、第七轮提示词第 6 节）。

模型只允许引用本次任务字幕轨道里的 segment_id；
时间一律由服务端根据片段计算，模型输出的任何时间字段都被忽略。
"""

from __future__ import annotations

from typing import Any, Iterable

from ..models import TranscriptSegment

CARD_TYPES = {
    "fact",
    "concept",
    "method",
    "pitfall",
    "highlight",
    "quote",
    "opinion",
    "context",
}


class EvidenceInvalid(Exception):
    """有效章节或卡片不足，整个分析不得发布。"""

    code = "EVIDENCE_INVALID"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class ContentInvalid(Exception):
    """模型输出结构不符合契约（例如快速总结缺少 headline）。"""

    code = "JSON_INVALID"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


def _clean_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()


def _string_list(value: Any, *, limit: int) -> list[str]:
    if not isinstance(value, list):
        return []
    result: list[str] = []
    for item in value:
        text = _clean_text(item)
        if text:
            result.append(text)
        if len(result) >= limit:
            break
    return result


def segment_payload(segment: TranscriptSegment) -> dict[str, Any]:
    return {
        "segment_id": segment.id,
        "start_seconds": segment.start_seconds,
        "end_seconds": segment.end_seconds,
        "text": segment.normalized_text,
    }


def _validate_quick(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ContentInvalid("快速总结不是 JSON 对象。")
    headline = _clean_text(payload.get("headline"))
    if not headline:
        raise ContentInvalid("快速总结缺少 headline。")
    bullets = _string_list(payload.get("bullets"), limit=8)
    if not bullets:
        raise ContentInvalid("快速总结缺少 bullets。")
    key_terms = _string_list(payload.get("key_terms"), limit=8)
    return {"headline": headline, "bullets": bullets, "key_terms": key_terms}


def _validate_chapters(
    payload: Any,
    *,
    ordered: list[TranscriptSegment],
    allowed: dict[str, TranscriptSegment],
) -> tuple[list[dict[str, Any]], list[str]]:
    warnings: list[str] = []
    if not isinstance(payload, dict):
        raise ContentInvalid("详细总结不是 JSON 对象。")
    overview = _clean_text(payload.get("overview"))
    if not overview:
        raise ContentInvalid("详细总结缺少 overview。")
    raw_chapters = payload.get("chapters")
    if not isinstance(raw_chapters, list):
        raise ContentInvalid("详细总结缺少 chapters 数组。")

    position = {segment.id: index for index, segment in enumerate(ordered)}
    chapters: list[dict[str, Any]] = []
    for position_index, raw in enumerate(raw_chapters, start=1):
        label = f"章节 {position_index}"
        if not isinstance(raw, dict):
            warnings.append(f"{label} 已丢弃：不是 JSON 对象。")
            continue
        title = _clean_text(raw.get("title"))
        summary = _clean_text(raw.get("summary"))
        start_id = _clean_text(raw.get("start_segment_id"))
        end_id = _clean_text(raw.get("end_segment_id"))
        if not title or not summary:
            warnings.append(f"{label} 已丢弃：缺少标题或摘要。")
            continue
        if start_id not in allowed or end_id not in allowed:
            warnings.append(f"{label} 已丢弃：引用了未知字幕片段。")
            continue
        start_pos = position[start_id]
        end_pos = position[end_id]
        if end_pos < start_pos:
            warnings.append(f"{label} 已丢弃：结束片段早于开始片段。")
            continue
        evidence_segments = ordered[start_pos : end_pos + 1]
        chapters.append(
            {
                "title": title,
                "summary": summary,
                "start_seconds": min(item.start_seconds for item in evidence_segments),
                "end_seconds": max(item.end_seconds for item in evidence_segments),
                "evidence": [segment_payload(item) for item in evidence_segments],
            }
        )
        # 丢弃非法章节后重新编号，保证前端章节时间轴连续。
        chapters[-1]["index"] = len(chapters)

    chapters.sort(key=lambda item: item["start_seconds"])
    for index, chapter in enumerate(chapters, start=1):
        chapter["index"] = index
    return chapters, warnings


def _validate_cards(
    payload: Any,
    *,
    ordered: list[TranscriptSegment],
    allowed: dict[str, TranscriptSegment],
) -> tuple[list[dict[str, Any]], list[str]]:
    warnings: list[str] = []
    if not isinstance(payload, dict):
        raise ContentInvalid("知识卡片不是 JSON 对象。")
    raw_cards = payload.get("cards")
    if not isinstance(raw_cards, list):
        raise ContentInvalid("知识卡片缺少 cards 数组。")

    position = {segment.id: index for index, segment in enumerate(ordered)}
    cards: list[dict[str, Any]] = []
    for position_index, raw in enumerate(raw_cards, start=1):
        label = f"卡片 {position_index}"
        if not isinstance(raw, dict):
            warnings.append(f"{label} 已丢弃：不是 JSON 对象。")
            continue
        card_type = _clean_text(raw.get("type")).lower()
        title = _clean_text(raw.get("title"))
        explanation = _clean_text(raw.get("explanation"))
        if card_type not in CARD_TYPES:
            warnings.append(f"{label} 已丢弃：类型不合法。")
            continue
        if not title or not explanation:
            warnings.append(f"{label} 已丢弃：缺少标题或解释。")
            continue
        raw_segment_ids = raw.get("segment_ids")
        if not isinstance(raw_segment_ids, list) or not raw_segment_ids:
            warnings.append(f"{label} 已丢弃：没有引用任何字幕片段。")
            continue
        segment_ids: list[str] = []
        unknown = False
        for item in raw_segment_ids:
            segment_id = _clean_text(item)
            if segment_id not in allowed:
                unknown = True
                break
            if segment_id not in segment_ids:
                segment_ids.append(segment_id)
        if unknown:
            warnings.append(f"{label} 已丢弃：引用了未知字幕片段。")
            continue
        segment_ids.sort(key=lambda item: position[item])
        cards.append(
            {
                "type": card_type,
                "title": title,
                "explanation": explanation,
                "key_points": _string_list(raw.get("key_points"), limit=5),
                "segment_ids": segment_ids,
                "evidence": [segment_payload(allowed[item]) for item in segment_ids],
            }
        )

    if len(cards) < 3:
        raise EvidenceInvalid(
            f"有效知识卡片不足 3 张（{len(cards)} 张），本次分析不发布。"
        )
    return cards, warnings


def validate_analysis(
    *,
    quick: Any,
    detailed: Any,
    cards: Any,
    allowed: Iterable[TranscriptSegment],
) -> tuple[dict[str, Any], list[str]]:
    """校验三段模型输出；返回可落库的干净结构与警告列表。"""
    allowed_map = {segment.id: segment for segment in allowed}
    ordered = sorted(allowed_map.values(), key=lambda item: item.segment_index)
    if not allowed_map:
        raise EvidenceInvalid("本次任务没有可用的字幕片段。")

    clean_quick = _validate_quick(quick)
    chapters, chapter_warnings = _validate_chapters(
        detailed, ordered=ordered, allowed=allowed_map
    )
    clean_cards, card_warnings = _validate_cards(
        cards, ordered=ordered, allowed=allowed_map
    )
    if not chapters:
        raise EvidenceInvalid("没有可发布的章节，本次分析不发布。")

    return (
        {
            "quick": clean_quick,
            "detailed": {
                "overview": _clean_text(detailed.get("overview")),
                "chapters": chapters,
            },
            "cards": clean_cards,
        },
        chapter_warnings + card_warnings,
    )
