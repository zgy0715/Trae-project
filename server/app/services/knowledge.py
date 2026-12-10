"""知识库、成员关系、概念聚合与图谱数据。"""

from __future__ import annotations

import json
import unicodedata
from hashlib import sha256
from threading import Lock
from typing import Any, Iterable

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..core.errors import ApiError, not_found
from ..models import (
    Analysis,
    CardEvidence,
    ConceptRelation,
    KnowledgeBase,
    KnowledgeBaseVideo,
    KnowledgeCard,
    Video,
    utcnow,
)
from .analysis_service import iso_utc, video_list_item
from .auth import add_audit

CONCEPT_REF_LIMIT = 120
# 部署约束为单 API Worker；避免并发 GET 在同一进程内互相覆盖确定性关系。
_RELATION_SYNC_LOCK = Lock()


def normalize_concept(name: str) -> str:
    text = unicodedata.normalize("NFKC", name or "")
    return " ".join(text.split()).casefold()


def concept_key(name: str) -> str:
    return normalize_concept(name)[:CONCEPT_REF_LIMIT]


def concept_node_id(kb_id: str, key: str) -> str:
    digest = sha256(f"{kb_id}:{key}".encode("utf-8")).hexdigest()[:24]
    return f"concept:{digest}"


def parse_json_list(value: str | None) -> list[Any]:
    try:
        parsed = json.loads(value or "[]")
    except json.JSONDecodeError:
        return []
    return parsed if isinstance(parsed, list) else []


def get_owned_kb(db: Session, owner_id: str, kb_id: str) -> KnowledgeBase:
    kb = db.scalar(
        select(KnowledgeBase).where(
            KnowledgeBase.id == kb_id,
            KnowledgeBase.owner_id == owner_id,
        )
    )
    if kb is None:
        raise not_found("知识库不存在。")
    return kb


def get_owned_video(db: Session, owner_id: str, video_id: str) -> Video:
    video = db.scalar(
        select(Video).where(Video.id == video_id, Video.owner_id == owner_id)
    )
    if video is None:
        raise not_found("视频不存在。")
    return video


def member_video_ids(db: Session, kb_id: str) -> list[str]:
    return list(
        db.scalars(
            select(KnowledgeBaseVideo.video_id).where(
                KnowledgeBaseVideo.kb_id == kb_id
            )
        ).all()
    )


def _published_analyses(
    db: Session, owner_id: str, video_ids: Iterable[str]
) -> list[Analysis]:
    ids = list(video_ids)
    if not ids:
        return []
    return list(
        db.scalars(
            select(Analysis)
            .where(
                Analysis.owner_id == owner_id,
                Analysis.video_id.in_(ids),
                Analysis.status == "published",
            )
            .order_by(Analysis.published_at.desc())
        ).all()
    )


def load_kb_cards(db: Session, kb: KnowledgeBase) -> list[dict[str, Any]]:
    """读取库内已发布卡片，并解析出每张卡关联的概念。"""
    video_ids = member_video_ids(db, kb.id)
    analyses = _published_analyses(db, kb.owner_id, video_ids)
    if not analyses:
        return []

    videos = {
        video.id: video
        for video in db.scalars(
            select(Video).where(Video.id.in_([a.video_id for a in analyses]))
        ).all()
    }
    cards = list(
        db.scalars(
            select(KnowledgeCard)
            .where(
                KnowledgeCard.analysis_id.in_([a.id for a in analyses]),
                KnowledgeCard.owner_id == kb.owner_id,
                KnowledgeCard.status != "hidden",
            )
            .order_by(KnowledgeCard.analysis_id.asc(), KnowledgeCard.card_index.asc())
        ).all()
    )
    if not cards:
        return []

    evidence_counts = dict(
        db.execute(
            select(CardEvidence.card_id, func.count())
            .where(CardEvidence.card_id.in_([card.id for card in cards]))
            .group_by(CardEvidence.card_id)
        ).all()
    )

    analysis_by_id = {analysis.id: analysis for analysis in analyses}
    result: list[dict[str, Any]] = []
    for card in cards:
        analysis = analysis_by_id.get(card.analysis_id)
        video = videos.get(analysis.video_id) if analysis else None
        if analysis is None or video is None:
            continue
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
        if not isinstance(key_points, list):
            key_points = []

        searchable = normalize_concept(
            " ".join(
                [card.title, card.explanation, " ".join(str(item) for item in key_points)]
            )
        )
        matched: list[tuple[str, str]] = []
        seen: set[str] = set()
        for term in terms:
            if not isinstance(term, str):
                continue
            key = concept_key(term)
            display = " ".join(unicodedata.normalize("NFKC", term).split())
            if not key or key in seen:
                continue
            if key in searchable:
                matched.append((key, display))
                seen.add(key)
        if not matched:
            display = " ".join(unicodedata.normalize("NFKC", card.title).split())
            key = concept_key(display)
            if key:
                matched.append((key, display))

        result.append(
            {
                "card": card,
                "analysis": analysis,
                "video": video,
                "evidence_count": int(evidence_counts.get(card.id, 0)),
                "concepts": matched,
            }
        )
    return result


def build_concepts(
    db: Session, kb: KnowledgeBase, cards: list[dict[str, Any]] | None = None
) -> list[dict[str, Any]]:
    rows = load_kb_cards(db, kb) if cards is None else cards
    grouped: dict[str, dict[str, Any]] = {}
    for row in rows:
        card = row["card"]
        for key, display in row["concepts"]:
            concept = grouped.setdefault(
                key,
                {
                    "key": key,
                    "name": display,
                    "card_ids": [],
                    "video_ids": [],
                    "evidence_count": 0,
                },
            )
            concept["card_ids"].append(card.id)
            if row["video"].id not in concept["video_ids"]:
                concept["video_ids"].append(row["video"].id)
            concept["evidence_count"] += row["evidence_count"]
    concepts = list(grouped.values())
    concepts.sort(key=lambda item: (-len(item["card_ids"]), item["name"]))
    return concepts


def public_concepts(concepts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "name": concept["name"],
            "card_count": len(concept["card_ids"]),
            "video_count": len(concept["video_ids"]),
        }
        for concept in concepts
    ]


def kb_stats(db: Session, kb: KnowledgeBase) -> dict[str, int]:
    video_count = db.scalar(
        select(func.count())
        .select_from(KnowledgeBaseVideo)
        .where(KnowledgeBaseVideo.kb_id == kb.id)
    ) or 0
    cards = load_kb_cards(db, kb)
    return {"video_count": int(video_count), "card_count": len(cards)}


def kb_summary(db: Session, kb: KnowledgeBase) -> dict[str, Any]:
    stats = kb_stats(db, kb)
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description,
        "video_count": stats["video_count"],
        "card_count": stats["card_count"],
        "archived_at": iso_utc(kb.archived_at),
        "created_at": iso_utc(kb.created_at),
        "updated_at": iso_utc(kb.updated_at),
    }


def kb_detail(db: Session, kb: KnowledgeBase) -> dict[str, Any]:
    memberships = db.execute(
        select(KnowledgeBaseVideo, Video)
        .join(Video, Video.id == KnowledgeBaseVideo.video_id)
        .where(
            KnowledgeBaseVideo.kb_id == kb.id,
            Video.owner_id == kb.owner_id,
        )
        .order_by(KnowledgeBaseVideo.added_at.desc())
    ).all()
    videos = []
    for membership, video in memberships:
        item = video_list_item(db, video)
        item["added_at"] = iso_utc(membership.added_at)
        videos.append(item)
    cards = load_kb_cards(db, kb)
    concepts = build_concepts(db, kb, cards)
    data = kb_summary(db, kb)
    data["videos"] = videos
    data["concepts"] = public_concepts(concepts)
    return data


def kb_videos(db: Session, kb: KnowledgeBase) -> list[dict[str, Any]]:
    memberships = db.execute(
        select(KnowledgeBaseVideo, Video)
        .join(Video, Video.id == KnowledgeBaseVideo.video_id)
        .where(
            KnowledgeBaseVideo.kb_id == kb.id,
            Video.owner_id == kb.owner_id,
        )
        .order_by(KnowledgeBaseVideo.added_at.desc())
    ).all()
    items = []
    for membership, video in memberships:
        item = video_list_item(db, video)
        item["added_at"] = iso_utc(membership.added_at)
        items.append(item)
    return items


def list_kbs(
    db: Session,
    owner_id: str,
    video_id: str | None = None,
    *,
    status: str = "active",
) -> list[dict[str, Any]]:
    query = select(KnowledgeBase).where(KnowledgeBase.owner_id == owner_id)
    if status == "active":
        query = query.where(KnowledgeBase.archived_at.is_(None))
    elif status == "archived":
        query = query.where(KnowledgeBase.archived_at.is_not(None))
    if video_id:
        query = query.where(
            KnowledgeBase.id.in_(
                select(KnowledgeBaseVideo.kb_id).where(
                    KnowledgeBaseVideo.video_id == video_id,
                    KnowledgeBaseVideo.owner_id == owner_id,
                )
            )
        )
    kbs = db.scalars(query.order_by(KnowledgeBase.updated_at.desc())).all()
    return [kb_summary(db, kb) for kb in kbs]


def create_kb(
    db: Session, owner_id: str, name: str, description: str | None
) -> KnowledgeBase:
    clean_name = " ".join(name.split())
    if not clean_name:
        raise ApiError(400, "INVALID_KB_INPUT", "知识库名称不能为空。")
    existing = db.scalar(
        select(KnowledgeBase).where(
            KnowledgeBase.owner_id == owner_id,
            KnowledgeBase.name == clean_name,
        )
    )
    if existing is not None:
        raise ApiError(409, "KB_NAME_TAKEN", "同名知识库已存在。")
    kb = KnowledgeBase(
        owner_id=owner_id,
        name=clean_name,
        description=(description or "").strip() or None,
    )
    db.add(kb)
    db.flush()
    add_audit(db, owner_id, "kb.created", "knowledge_base", kb.id, {"name": kb.name})
    return kb


def update_kb(
    db: Session,
    kb: KnowledgeBase,
    *,
    name: str | None = None,
    description: str | None = None,
    archived: bool | None = None,
) -> KnowledgeBase:
    if name is not None:
        clean_name = " ".join(name.split())
        if not clean_name:
            raise ApiError(400, "INVALID_KB_INPUT", "知识库名称不能为空。")
        existing = db.scalar(
            select(KnowledgeBase).where(
                KnowledgeBase.owner_id == kb.owner_id,
                KnowledgeBase.name == clean_name,
                KnowledgeBase.id != kb.id,
            )
        )
        if existing is not None:
            raise ApiError(409, "KB_NAME_TAKEN", "同名知识库已存在。")
        kb.name = clean_name
    if description is not None:
        kb.description = description.strip() or None
    content_changed = name is not None or description is not None
    if archived is not None:
        if archived and kb.archived_at is None:
            kb.archived_at = utcnow()
            add_audit(
                db,
                kb.owner_id,
                "kb.archived",
                "knowledge_base",
                kb.id,
                {"name": kb.name},
            )
        elif not archived and kb.archived_at is not None:
            kb.archived_at = None
            add_audit(
                db,
                kb.owner_id,
                "kb.restored",
                "knowledge_base",
                kb.id,
                {"name": kb.name},
            )
    kb.updated_at = utcnow()
    if content_changed:
        add_audit(
            db,
            kb.owner_id,
            "kb.updated",
            "knowledge_base",
            kb.id,
            {"name": kb.name},
        )
    db.flush()
    return kb


def delete_kb(db: Session, kb: KnowledgeBase) -> int:
    detached = db.scalar(
        select(func.count())
        .select_from(KnowledgeBaseVideo)
        .where(KnowledgeBaseVideo.kb_id == kb.id)
    ) or 0
    add_audit(
        db,
        kb.owner_id,
        "kb.deleted",
        "knowledge_base",
        kb.id,
        {"name": kb.name, "detached_video_count": int(detached)},
    )
    db.delete(kb)
    db.flush()
    return int(detached)


def add_video(db: Session, kb: KnowledgeBase, video: Video) -> tuple[KnowledgeBaseVideo, bool]:
    existing = db.scalar(
        select(KnowledgeBaseVideo).where(
            KnowledgeBaseVideo.kb_id == kb.id,
            KnowledgeBaseVideo.video_id == video.id,
        )
    )
    if existing is not None:
        return existing, True
    membership = KnowledgeBaseVideo(
        owner_id=kb.owner_id,
        kb_id=kb.id,
        video_id=video.id,
    )
    db.add(membership)
    kb.updated_at = utcnow()
    add_audit(
        db,
        kb.owner_id,
        "kb.video_added",
        "knowledge_base",
        kb.id,
        {"video_id": video.id},
    )
    db.flush()
    return membership, False


def remove_video(db: Session, kb: KnowledgeBase, video_id: str) -> None:
    membership = db.scalar(
        select(KnowledgeBaseVideo).where(
            KnowledgeBaseVideo.kb_id == kb.id,
            KnowledgeBaseVideo.video_id == video_id,
            KnowledgeBaseVideo.owner_id == kb.owner_id,
        )
    )
    if membership is None:
        raise not_found("该视频不在此知识库中。")
    db.delete(membership)
    kb.updated_at = utcnow()
    add_audit(
        db,
        kb.owner_id,
        "kb.video_removed",
        "knowledge_base",
        kb.id,
        {"video_id": video_id},
    )
    db.flush()


def ensure_deterministic_relations(
    db: Session, kb: KnowledgeBase, cards: list[dict[str, Any]] | None = None
) -> None:
    """同步确定性关系；不触碰 proposed，也不重写没有变化的关系。"""
    with _RELATION_SYNC_LOCK:
        rows = load_kb_cards(db, kb) if cards is None else cards
        desired: dict[tuple[str, str, str, str, str], str] = {}
        for row in rows:
            card = row["card"]
            evidence = json.dumps([card.id], ensure_ascii=False)
            desired[("card", card.id, "video", row["video"].id, "EVIDENCED_BY")] = evidence
            for key, _display in row["concepts"]:
                desired[("card", card.id, "concept", key, "MENTIONS")] = evidence

        existing = list(
            db.scalars(
                select(ConceptRelation).where(
                    ConceptRelation.kb_id == kb.id,
                    ConceptRelation.origin == "deterministic",
                )
            ).all()
        )
        retained: set[tuple[str, str, str, str, str]] = set()
        obsolete_ids: list[str] = []
        for relation in existing:
            key = (
                relation.source_kind,
                relation.source_ref,
                relation.target_kind,
                relation.target_ref,
                relation.relation_type,
            )
            if key not in desired or key in retained:
                obsolete_ids.append(relation.id)
                continue
            retained.add(key)
            if relation.evidence_card_ids != desired[key]:
                relation.evidence_card_ids = desired[key]
            if relation.status != "active":
                relation.status = "active"

        if obsolete_ids:
            # 批量删除不对陈旧 ORM 行数作假设，避免并发同步产生 SAWarning。
            db.execute(delete(ConceptRelation).where(ConceptRelation.id.in_(obsolete_ids)))
            for relation in existing:
                if relation.id in obsolete_ids:
                    db.expunge(relation)

        for key, evidence in desired.items():
            if key in retained:
                continue
            source_kind, source_ref, target_kind, target_ref, relation_type = key
            db.add(
                ConceptRelation(
                    owner_id=kb.owner_id,
                    kb_id=kb.id,
                    source_kind=source_kind,
                    source_ref=source_ref,
                    target_kind=target_kind,
                    target_ref=target_ref,
                    relation_type=relation_type,
                    origin="deterministic",
                    status="active",
                    evidence_card_ids=evidence,
                )
            )
        db.flush()


def _proposed_edges(
    db: Session,
    kb: KnowledgeBase,
    concept_keys: set[str],
    node_by_concept: dict[str, str],
) -> list[dict[str, Any]]:
    edges: list[dict[str, Any]] = []
    relations = db.scalars(
        select(ConceptRelation).where(
            ConceptRelation.kb_id == kb.id,
            ConceptRelation.origin == "proposed",
            ConceptRelation.status.in_(("proposed", "active")),
        )
    ).all()
    for relation in relations:
        if relation.source_kind != "concept" or relation.target_kind != "concept":
            continue
        if relation.source_ref not in concept_keys or relation.target_ref not in concept_keys:
            continue
        edges.append(
            {
                "id": relation.id,
                "source": node_by_concept[relation.source_ref],
                "target": node_by_concept[relation.target_ref],
                "type": relation.relation_type,
                "origin": "proposed",
                "status": relation.status,
                "evidence_card_ids": parse_json_list(relation.evidence_card_ids),
            }
        )
    return edges


def graph_data(
    db: Session,
    kb: KnowledgeBase,
    *,
    types: set[str],
    q: str = "",
    limit: int = 60,
) -> dict[str, Any]:
    cards = load_kb_cards(db, kb)
    concepts = build_concepts(db, kb, cards)
    memberships = db.execute(
        select(KnowledgeBaseVideo, Video)
        .join(Video, Video.id == KnowledgeBaseVideo.video_id)
        .where(
            KnowledgeBaseVideo.kb_id == kb.id,
            Video.owner_id == kb.owner_id,
        )
    ).all()

    keyword = q.strip().casefold()
    if keyword:
        memberships = [
            (membership, video)
            for membership, video in memberships
            if keyword in video.title.casefold()
        ]
        concepts = [
            concept
            for concept in concepts
            if keyword in concept["name"].casefold()
        ]

    concept_keys = {concept["key"] for concept in concepts}
    concept_nodes = {
        concept["key"]: concept_node_id(kb.id, concept["key"]) for concept in concepts
    }

    video_evidence: dict[str, int] = {}
    video_cards: dict[str, int] = {}
    video_card_ids: dict[str, list[str]] = {}
    concept_card_ids: dict[str, list[str]] = {}
    for row in cards:
        video_id = row["video"].id
        card_id = row["card"].id
        video_evidence[video_id] = video_evidence.get(video_id, 0) + row["evidence_count"]
        video_cards[video_id] = video_cards.get(video_id, 0) + 1
        video_card_ids.setdefault(video_id, []).append(card_id)
        for key, _display in row["concepts"]:
            concept_card_ids.setdefault(key, []).append(card_id)

    nodes: list[dict[str, Any]] = []
    if "video" in types:
        for _membership, video in memberships:
            nodes.append(
                {
                    "id": f"video:{video.id}",
                    "type": "video",
                    "label": video.title,
                    "video_id": video.id,
                    "card_count": video_cards.get(video.id, 0),
                    "evidence_count": video_evidence.get(video.id, 0),
                    "evidence_card_ids": video_card_ids.get(video.id, []),
                }
            )
    if "concept" in types:
        for concept in concepts:
            nodes.append(
                {
                    "id": concept_nodes[concept["key"]],
                    "type": "concept",
                    "label": concept["name"],
                    "concept_key": concept["key"],
                    "card_count": len(concept["card_ids"]),
                    "video_count": len(concept["video_ids"]),
                    "evidence_count": concept["evidence_count"],
                    "evidence_card_ids": concept_card_ids.get(concept["key"], []),
                }
            )
    if "card" in types:
        for row in cards:
            card = row["card"]
            nodes.append(
                {
                    "id": f"card:{card.id}",
                    "type": "card",
                    "label": card.title,
                    "card_id": card.id,
                    "video_id": row["video"].id,
                    "evidence_count": row["evidence_count"],
                    "evidence_card_ids": [card.id],
                }
            )

    node_ids = {node["id"] for node in nodes}
    edges: list[dict[str, Any]] = []

    if "video" in types and "concept" in types:
        aggregates: dict[tuple[str, str], list[str]] = {}
        for row in cards:
            video_id = row["video"].id
            if f"video:{video_id}" not in node_ids:
                continue
            for key, _display in row["concepts"]:
                if key not in concept_keys:
                    continue
                aggregates.setdefault((video_id, key), []).append(row["card"].id)
        for (video_id, key), card_ids in aggregates.items():
            edges.append(
                {
                    "id": f"det:video:{video_id}:concept:{key}",
                    "source": f"video:{video_id}",
                    "target": concept_nodes[key],
                    "type": "MENTIONS",
                    "origin": "deterministic",
                    "status": "active",
                    "evidence_card_ids": card_ids,
                }
            )

    if "card" in types:
        for row in cards:
            card = row["card"]
            card_node = f"card:{card.id}"
            if card_node not in node_ids:
                continue
            edge_base = {
                "origin": "deterministic",
                "status": "active",
                "evidence_card_ids": [card.id],
            }
            if f"video:{card.video_id}" in node_ids:
                edges.append(
                    {
                        "id": f"det:card:{card.id}:video",
                        "source": card_node,
                        "target": f"video:{card.video_id}",
                        "type": "EVIDENCED_BY",
                        **edge_base,
                    }
                )
            for key, _display in row["concepts"]:
                concept_node = concept_nodes.get(key)
                if concept_node and concept_node in node_ids:
                    edges.append(
                        {
                            "id": f"det:card:{card.id}:concept:{key}",
                            "source": card_node,
                            "target": concept_node,
                            "type": "MENTIONS",
                            **edge_base,
                        }
                    )

    if "concept" in types:
        for edge in _proposed_edges(db, kb, concept_keys, concept_nodes):
            if edge["source"] in node_ids and edge["target"] in node_ids:
                edges.append(edge)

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
