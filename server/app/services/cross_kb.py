"""跨库概念候选：生成、查询与审核。

规则（docs/02 P0-XKB、docs/04 决策 10）：
- 候选只连接两个不同知识库里的概念，接受后**不合并**任何概念。
- 只做确定性匹配（规范化概念名完全相同），并保存双侧真实字幕证据；
  不做 LLM 猜测，也就不会产生“看起来很像”的假候选。
- 已拒绝的候选再次生成时返回原记录，不重复打扰。
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.errors import ApiError, not_found
from ..models import (
    CardEvidence,
    CrossKbEvidence,
    CrossKbLink,
    KnowledgeBase,
    SubtitleTrack,
    TranscriptSegment,
    Video,
    utcnow,
)
from .knowledge import (
    build_concepts,
    concept_node_id,
    get_owned_kb,
    graph_data,
    load_kb_cards,
)

REVIEW_STATUSES = {"accepted", "rejected", "later"}
EVIDENCE_PER_SIDE = 2


def _ordered_pair(kb_a: KnowledgeBase, kb_b: KnowledgeBase) -> tuple[KnowledgeBase, KnowledgeBase]:
    """把库按 id 排序，保证 (A,B) 与 (B,A) 生成同一个候选键。"""
    if kb_a.id <= kb_b.id:
        return kb_a, kb_b
    return kb_b, kb_a


def candidate_key_for(kb_a_id: str, kb_b_id: str, left_ref: str, right_ref: str) -> str:
    first, second = sorted((left_ref, right_ref))
    raw = f"{kb_a_id}|{kb_b_id}|{first}|{second}"
    return sha256(raw.encode("utf-8")).hexdigest()[:40]


def _concept_cards(
    cards: list[dict[str, Any]]
) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in cards:
        for key, _display in row["concepts"]:
            grouped.setdefault(key, []).append(row)
    return grouped


def _side_evidence(
    db: Session, owner_id: str, rows: list[dict[str, Any]]
) -> list[tuple[str | None, TranscriptSegment, str]]:
    """取该概念下前 N 条真实字幕片段（去重、按时间稳定排序）。"""
    picked: list[tuple[str | None, TranscriptSegment, str]] = []
    seen: set[str] = set()
    for row in rows:
        card = row["card"]
        segments = list(
            db.scalars(
                select(TranscriptSegment)
                .join(CardEvidence, CardEvidence.segment_id == TranscriptSegment.id)
                .where(
                    CardEvidence.card_id == card.id,
                    TranscriptSegment.owner_id == owner_id,
                )
                .order_by(TranscriptSegment.segment_index.asc())
            ).all()
        )
        for segment in segments:
            if segment.id in seen:
                continue
            seen.add(segment.id)
            picked.append((card.id, segment, row["video"].id))
            break
        if len(picked) >= EVIDENCE_PER_SIDE:
            break
    return picked


def _write_link_evidence(
    db: Session,
    link: CrossKbLink,
    left_evidence: list[tuple[str | None, TranscriptSegment, str]],
    right_evidence: list[tuple[str | None, TranscriptSegment, str]],
) -> None:
    for side, evidence in (("left", left_evidence), ("right", right_evidence)):
        for card_id, segment, _video_id in evidence:
            db.add(
                CrossKbEvidence(
                    owner_id=link.owner_id,
                    link_id=link.id,
                    side=side,
                    card_id=card_id,
                    segment_id=segment.id,
                )
            )


def _repair_incomplete_link(
    db: Session,
    link: CrossKbLink,
    left_evidence: list[tuple[str | None, TranscriptSegment, str]],
    right_evidence: list[tuple[str | None, TranscriptSegment, str]],
) -> None:
    """修复旧版本留下的半成品，不改变用户已经作出的审核决定。"""
    sides = set(
        db.scalars(
            select(CrossKbEvidence.side).where(CrossKbEvidence.link_id == link.id)
        ).all()
    )
    if {"left", "right"}.issubset(sides):
        return
    if not left_evidence or not right_evidence:
        return
    db.execute(delete(CrossKbEvidence).where(CrossKbEvidence.link_id == link.id))
    _write_link_evidence(db, link, left_evidence, right_evidence)
    db.flush()


def generate_candidates(
    db: Session, owner_id: str, kb_a_id: str, kb_b_id: str
) -> list[CrossKbLink]:
    """为两个知识库生成同名概念候选；已存在的候选保持原审核状态。"""
    if kb_a_id == kb_b_id:
        raise ApiError(400, "SCOPE_INVALID", "请选择两个不同的知识库。")
    kb_a = get_owned_kb(db, owner_id, kb_a_id)
    kb_b = get_owned_kb(db, owner_id, kb_b_id)
    left_kb, right_kb = _ordered_pair(kb_a, kb_b)

    left_cards = load_kb_cards(db, left_kb)
    right_cards = load_kb_cards(db, right_kb)
    left_concepts = _concept_cards(left_cards)
    right_concepts = _concept_cards(right_cards)
    left_names = {concept["key"]: concept["name"] for concept in build_concepts(db, left_kb, left_cards)}
    right_names = {
        concept["key"]: concept["name"] for concept in build_concepts(db, right_kb, right_cards)
    }

    created: list[CrossKbLink] = []
    for key in sorted(set(left_concepts) & set(right_concepts)):
        candidate_key = candidate_key_for(left_kb.id, right_kb.id, key, key)
        left_evidence = _side_evidence(db, owner_id, left_concepts[key])
        right_evidence = _side_evidence(db, owner_id, right_concepts[key])
        left_videos = {video_id for _card, _segment, video_id in left_evidence}
        right_videos = {video_id for _card, _segment, video_id in right_evidence}

        # 同一视频同时属于两个库时，不能把同一段字幕当成跨库独立佐证。
        # 优先取对方库没有的视频；取不到时保留本侧全部，但最终必须存在不同视频的证据对。
        left_preferred = [
            item for item in left_evidence if item[2] not in right_videos
        ] or left_evidence
        right_preferred = [
            item for item in right_evidence if item[2] not in left_videos
        ] or right_evidence
        if not any(
            left_item[2] != right_item[2]
            for left_item in left_preferred
            for right_item in right_preferred
        ):
            continue
        left_evidence = left_preferred
        right_evidence = right_preferred
        existing = db.scalar(
            select(CrossKbLink).where(
                CrossKbLink.owner_id == owner_id,
                CrossKbLink.candidate_key == candidate_key,
            )
        )
        if existing is not None:
            _repair_incomplete_link(db, existing, left_evidence, right_evidence)
            created.append(existing)
            continue
        if not left_evidence or not right_evidence:
            continue

        name = left_names.get(key) or right_names.get(key) or key
        link = CrossKbLink(
            owner_id=owner_id,
            kb_a_id=left_kb.id,
            kb_b_id=right_kb.id,
            left_ref=key,
            right_ref=key,
            candidate_key=candidate_key,
            match_method="normalized_name",
            reason=(
                f"两个知识库都有同名概念「{name}」："
                f"《{left_kb.name}》{len(left_concepts[key])} 张卡片，"
                f"《{right_kb.name}》{len(right_concepts[key])} 张卡片。"
                "接受只建立连接，不会合并概念。"
            ),
            score=float(min(len(left_concepts[key]), len(right_concepts[key]))),
            status="pending",
        )
        # 候选行和双侧证据必须处于同一个保存点，任何失败都不能留下半成品。
        savepoint = db.begin_nested()
        try:
            db.add(link)
            db.flush()
            _write_link_evidence(db, link, left_evidence, right_evidence)
            db.flush()
            savepoint.commit()
        except IntegrityError:
            savepoint.rollback()
            existing = db.scalar(
                select(CrossKbLink).where(
                    CrossKbLink.owner_id == owner_id,
                    CrossKbLink.candidate_key == candidate_key,
                )
            )
            if existing is None:
                raise
            _repair_incomplete_link(db, existing, left_evidence, right_evidence)
            created.append(existing)
            continue
        created.append(link)
    db.flush()
    return created


def _evidence_payload(db: Session, link: CrossKbLink) -> dict[str, list[dict[str, Any]]]:
    rows = db.execute(
        select(CrossKbEvidence, TranscriptSegment)
        .join(TranscriptSegment, TranscriptSegment.id == CrossKbEvidence.segment_id)
        .where(CrossKbEvidence.link_id == link.id)
        .order_by(TranscriptSegment.segment_index.asc())
    ).all()
    if not rows:
        return {"left": [], "right": []}

    track_ids = {segment.track_id for _e, segment in rows}
    tracks = {
        track.id: track
        for track in db.scalars(
            select(SubtitleTrack).where(SubtitleTrack.id.in_(track_ids))
        ).all()
    }
    video_ids = {track.video_id for track in tracks.values()}
    videos = {
        video.id: video
        for video in db.scalars(
            select(Video).where(Video.id.in_(video_ids))
        ).all()
    }

    payload: dict[str, list[dict[str, Any]]] = {"left": [], "right": []}
    for evidence, segment in rows:
        track = tracks.get(segment.track_id)
        video = videos.get(track.video_id) if track else None
        payload.setdefault(evidence.side, []).append(
            {
                "segment_id": segment.id,
                "card_id": evidence.card_id,
                "video_id": video.id if video else None,
                "video_title": video.title if video else "未知视频",
                "part_key": video.part_key if video else "1",
                "original_url": video.original_url if video else "",
                "start_seconds": segment.start_seconds,
                "end_seconds": segment.end_seconds,
                "text": segment.normalized_text,
            }
        )
    return payload


def _payload_crosses_videos(evidence: dict[str, list[dict[str, Any]]]) -> bool:
    """两侧必须存在不同视频的证据对；同视频重复收录不算跨库佐证。"""
    left_videos = {
        item.get("video_id") for item in evidence.get("left", []) if item.get("video_id")
    }
    right_videos = {
        item.get("video_id") for item in evidence.get("right", []) if item.get("video_id")
    }
    return any(
        left_video != right_video
        for left_video in left_videos
        for right_video in right_videos
    )


@dataclass
class _KbNames:
    """单个知识库的概念显示名缓存，避免按候选重复扫描全部卡片。"""

    name: str
    concepts: dict[str, str]


def _kb_names(db: Session, kb_id: str) -> _KbNames:
    kb = db.get(KnowledgeBase, kb_id)
    if kb is None:
        return _KbNames(name="", concepts={})
    cards = load_kb_cards(db, kb)
    return _KbNames(
        name=kb.name,
        concepts={
            concept["key"]: concept["name"] for concept in build_concepts(db, kb, cards)
        },
    )


def link_payload(
    db: Session,
    link: CrossKbLink,
    cache: dict[str, _KbNames] | None = None,
) -> dict[str, Any]:
    cache = {} if cache is None else cache
    left_kb = cache.get(link.kb_a_id) or cache.setdefault(
        link.kb_a_id, _kb_names(db, link.kb_a_id)
    )
    right_kb = cache.get(link.kb_b_id) or cache.setdefault(
        link.kb_b_id, _kb_names(db, link.kb_b_id)
    )
    evidence = _evidence_payload(db, link)
    return {
        "id": link.id,
        "status": link.status,
        "match_method": link.match_method,
        "reason": link.reason,
        "score": link.score,
        "review_note": link.review_note,
        "created_at": link.created_at.isoformat() + "Z" if link.created_at else None,
        "reviewed_at": link.reviewed_at.isoformat() + "Z" if link.reviewed_at else None,
        "left": {
            "kb_id": link.kb_a_id,
            "kb_name": left_kb.name,
            "concept_key": link.left_ref,
            "concept_name": left_kb.concepts.get(link.left_ref, link.left_ref),
            "evidence": evidence.get("left", []),
        },
        "right": {
            "kb_id": link.kb_b_id,
            "kb_name": right_kb.name,
            "concept_key": link.right_ref,
            "concept_name": right_kb.concepts.get(link.right_ref, link.right_ref),
            "evidence": evidence.get("right", []),
        },
    }


def list_links(
    db: Session,
    owner_id: str,
    *,
    kb_a_id: str | None = None,
    kb_b_id: str | None = None,
    status: str | None = None,
) -> list[dict[str, Any]]:
    query = select(CrossKbLink).where(CrossKbLink.owner_id == owner_id)
    if kb_a_id and kb_b_id:
        first, second = sorted((kb_a_id, kb_b_id))
        query = query.where(
            CrossKbLink.kb_a_id == first, CrossKbLink.kb_b_id == second
        )
    elif kb_a_id:
        query = query.where(
            (CrossKbLink.kb_a_id == kb_a_id) | (CrossKbLink.kb_b_id == kb_a_id)
        )
    if status:
        query = query.where(CrossKbLink.status == status)
    links = list(
        db.scalars(query.order_by(CrossKbLink.created_at.desc())).all()
    )
    cache: dict[str, _KbNames] = {}
    payloads = [link_payload(db, link, cache) for link in links]
    return [
        payload
        for payload in payloads
        if _payload_crosses_videos(
            {"left": payload["left"]["evidence"], "right": payload["right"]["evidence"]}
        )
    ]


def get_link(db: Session, owner_id: str, link_id: str) -> CrossKbLink:
    link = db.scalar(
        select(CrossKbLink).where(
            CrossKbLink.id == link_id,
            CrossKbLink.owner_id == owner_id,
        )
    )
    if link is None:
        raise not_found("跨库候选不存在。")
    return link


def review_link(
    db: Session,
    link: CrossKbLink,
    *,
    status: str,
    note: str | None,
) -> CrossKbLink:
    if status not in REVIEW_STATUSES:
        raise ApiError(
            400, "REVIEW_STATUS_INVALID", "审核状态只能是 accepted / rejected / later。"
        )
    evidence = db.scalars(
        select(CrossKbEvidence).where(CrossKbEvidence.link_id == link.id)
    ).all()
    sides = {item.side for item in evidence}
    if status == "accepted" and not {"left", "right"}.issubset(sides):
        raise ApiError(
            400,
            "CROSS_KB_EVIDENCE_INCOMPLETE",
            "这个候选缺少一侧证据，不能接受。",
        )
    link.status = status
    link.review_note = (note or "").strip()[:500] or None
    link.reviewed_at = utcnow()
    return link


def cross_kb_graph_data(
    db: Session,
    kbs: list[KnowledgeBase],
    *,
    types: set[str],
    q: str = "",
    limit: int = 60,
) -> dict[str, Any]:
    """合并两个知识库的 2D 图谱，并把已接受的跨库候选画成 CROSS_KB 边。

    只有 `status=accepted` 的候选进入图谱：接受才建立连接，待审核/已拒绝不上图。
    节点 id 只做去重合并，不重命名任何概念，也不把两侧概念合并成一个节点。
    """
    merged_nodes: dict[str, dict[str, Any]] = {}
    merged_edges: dict[str, dict[str, Any]] = {}
    for kb in kbs:
        part = graph_data(db, kb, types=types, q=q, limit=limit)
        for node in part["nodes"]:
            merged_nodes.setdefault(node["id"], {**node, "kb_id": kb.id})
        for edge in part["edges"]:
            merged_edges.setdefault(edge["id"], edge)

    if "concept" in types:
        links = list(
            db.scalars(
                select(CrossKbLink).where(
                    CrossKbLink.owner_id == kbs[0].owner_id,
                    CrossKbLink.status == "accepted",
                    CrossKbLink.kb_a_id.in_([kb.id for kb in kbs]),
                    CrossKbLink.kb_b_id.in_([kb.id for kb in kbs]),
                )
            ).all()
        )
        for link in links:
            source = concept_node_id(link.kb_a_id, link.left_ref)
            target = concept_node_id(link.kb_b_id, link.right_ref)
            if source not in merged_nodes or target not in merged_nodes:
                # 概念被改名/移除或未通过 q 过滤时不上图，避免出现悬空边。
                continue
            if not _payload_crosses_videos(_evidence_payload(db, link)):
                # 旧版本留下的同视频候选不进入图谱，避免把重复收录画成跨库关系。
                continue
            evidence_ids = [
                row.card_id
                for row in db.scalars(
                    select(CrossKbEvidence).where(
                        CrossKbEvidence.link_id == link.id,
                        CrossKbEvidence.card_id.is_not(None),
                    )
                ).all()
                if row.card_id
            ]
            merged_edges[f"cross_kb:{link.id}"] = {
                "id": f"cross_kb:{link.id}",
                "source": source,
                "target": target,
                "type": "CROSS_KB",
                "origin": "deterministic",
                "status": "accepted",
                "evidence_card_ids": evidence_ids,
            }

    nodes = list(merged_nodes.values())
    edges = [
        edge
        for edge in merged_edges.values()
        if edge["source"] in merged_nodes and edge["target"] in merged_nodes
    ]
    total_nodes = len(nodes)
    limit = max(1, min(limit, 200))
    truncated = total_nodes > limit
    if truncated:
        priority = {"video": 0, "concept": 1, "card": 2}
        nodes.sort(
            key=lambda node: (
                priority.get(node["type"], 9),
                -int(node.get("evidence_count", 0)),
                str(node["label"]),
            )
        )
        nodes = nodes[:limit]
        kept = {node["id"] for node in nodes}
        edges = [
            edge for edge in edges if edge["source"] in kept and edge["target"] in kept
        ]

    return {
        "nodes": nodes,
        "edges": edges,
        "truncated": truncated,
        "total_nodes": total_nodes,
        "limit": limit,
    }
