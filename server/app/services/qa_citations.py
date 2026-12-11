"""核对回答正文、当次证据包和数据库中的真实字幕。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy.orm import Session

from ..models import SubtitleTrack, TranscriptSegment

if TYPE_CHECKING:
    from .qa import EvidenceItem

MARKER = re.compile(r"\[([0-9]+)\]")
# 按句号/问号/分号/换行切句，逗号不切：同一句里的断言要整体判断。
SENTENCE = re.compile(r"[^。！？!?；;\n]+[。！？!?；;\n]?")


@dataclass(frozen=True)
class CitedAnswer:
    """通过校验的回答正文与引用；citations 为空表示应拒答。"""

    answer: str
    citations: list[dict[str, Any]]


def validate_answer_citations(
    db: Session,
    *,
    answer: str,
    owner_id: str,
    pack: list[EvidenceItem],
    raw_citations: list[Any],
    scope_video_ids: set[str],
    scope_kb_ids: set[str],
) -> CitedAnswer:
    """校验正文编号，并只保留能从数据库逐项核对的引用。

    无效编号只丢弃它所在的整句，其余已取证内容继续保留；一条有效引用都不剩时
    才拒答。返回的引用按正文首次出现顺序连续编号 1..N，正文同步改写，避免
    [1][2][3][5] 这种跳号。
    """
    markers = MARKER.findall(answer)
    if not markers or any(len(marker) > 8 for marker in markers):
        return CitedAnswer("", [])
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
    if not validated:
        return CitedAnswer("", [])

    kept = "".join(
        sentence
        for sentence in SENTENCE.findall(answer)
        if all(int(marker) in validated for marker in MARKER.findall(sentence))
    )
    order: dict[int, int] = {}

    def renumber(match: re.Match[str]) -> str:
        old = int(match.group(1))
        if old not in order:
            order[old] = len(order) + 1
        return f"[{order[old]}]"

    cleaned = MARKER.sub(renumber, kept)
    if not order:
        return CitedAnswer("", [])
    citations = []
    for old, new in order.items():
        citation = dict(validated[old])
        citation["index"] = new
        citations.append(citation)
    return CitedAnswer(cleaned, citations)
