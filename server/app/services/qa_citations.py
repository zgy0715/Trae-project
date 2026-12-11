"""核对回答正文、当次证据包和数据库中的真实字幕。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from sqlalchemy.orm import Session

from ..models import SubtitleTrack, TranscriptSegment

if TYPE_CHECKING:
    from .qa import EvidenceItem


def validate_answer_citations(
    db: Session,
    *,
    answer: str,
    owner_id: str,
    pack: list[EvidenceItem],
    raw_citations: list[Any],
    scope_video_ids: set[str],
    scope_kb_ids: set[str],
) -> list[dict[str, Any]]:
    """任何正文编号无合法证据时整条拒答；返回实际使用的引用。"""
    markers = re.findall(r"\[([0-9]+)\]", answer)
    if not markers or any(len(marker) > 8 for marker in markers):
        return []
    used = list(dict.fromkeys(int(marker) for marker in markers))
    by_index = {item.index: item for item in pack}
    validated: dict[int, dict[str, Any]] = {}
    for raw in raw_citations:
        if isinstance(raw, int):
            index = raw
            extra: dict[str, Any] = {}
        elif isinstance(raw, dict):
            index = raw.get("index")
            extra = raw
        else:
            continue
        # bool 是 Python int 的子类，但不是 JSON 契约里的证据编号。
        if isinstance(index, bool) or not isinstance(index, int) or index not in used:
            continue
        item = by_index.get(index)
        if item is None or item.video_id not in scope_video_ids:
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
            or segment.owner_id != owner_id
            or track.owner_id != owner_id
            or track.video_id != item.video_id
        ):
            continue
        validated[index] = {
            "index": item.index,
            "segment_id": item.segment_id,
            "video_id": item.video_id,
            "kb_id": item.kb_id,
            "kb_ids": item.kb_ids_or_empty(),
            "video_title": item.video_title,
            "part_key": item.part_key,
            "start_seconds": segment.start_seconds,
            "end_seconds": segment.end_seconds,
            "text": segment.normalized_text,
        }
    if any(index not in validated for index in used):
        return []
    return [validated[index] for index in used]
