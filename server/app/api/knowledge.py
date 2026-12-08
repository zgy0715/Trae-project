"""知识库、成员关系、概念与图谱 API。"""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope, json_response
from ..core.errors import ApiError
from ..models import (
    Analysis,
    CardEvidence,
    ConceptRelation,
    KnowledgeBase,
    KnowledgeBaseVideo,
    KnowledgeCard,
    SubtitleTrack,
    TranscriptSegment,
    Video,
    utcnow,
)
from ..services.knowledge import (
    add_video,
    build_concepts,
    create_kb,
    delete_kb,
    ensure_deterministic_relations,
    get_owned_kb,
    get_owned_video,
    graph_data,
    kb_detail,
    kb_summary,
    kb_videos,
    list_kbs,
    load_kb_cards,
    parse_json_list,
    public_concepts,
    remove_video,
    update_kb,
)
from ..services.analysis_service import iso_utc

router = APIRouter(tags=["knowledge"])


class KnowledgeBaseCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=500)


class KnowledgeBasePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=500)


class KnowledgeBaseVideoAdd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    video_id: str = Field(min_length=1, max_length=36)


@router.get("/knowledge-bases")
def get_knowledge_bases(
    request: Request,
    video_id: str | None = None,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    if video_id:
        get_owned_video(db, context.user.id, video_id)
    return envelope({"items": list_kbs(db, context.user.id, video_id)}, request)


@router.post("/knowledge-bases", status_code=201)
def post_knowledge_base(
    payload: KnowledgeBaseCreate,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = create_kb(db, context.user.id, payload.name, payload.description)
    db.commit()
    return json_response(kb_summary(db, kb), request, status_code=201)


@router.get("/knowledge-bases/{kb_id}")
def get_knowledge_base(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    kb = get_owned_kb(db, context.user.id, kb_id)
    data = kb_detail(db, kb)
    ensure_deterministic_relations(db, kb)
    db.commit()
    return envelope(data, request)


@router.patch("/knowledge-bases/{kb_id}")
def patch_knowledge_base(
    kb_id: str,
    payload: KnowledgeBasePatch,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = get_owned_kb(db, context.user.id, kb_id)
    update_kb(db, kb, name=payload.name, description=payload.description)
    db.commit()
    return json_response(kb_summary(db, kb), request)


@router.delete("/knowledge-bases/{kb_id}")
def remove_knowledge_base(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = get_owned_kb(db, context.user.id, kb_id)
    detached = delete_kb(db, kb)
    db.commit()
    return json_response({"detached_video_count": detached}, request)


@router.get("/knowledge-bases/{kb_id}/videos")
def get_knowledge_base_videos(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    kb = get_owned_kb(db, context.user.id, kb_id)
    return envelope(kb_videos(db, kb), request)


@router.post("/knowledge-bases/{kb_id}/videos")
def post_knowledge_base_video(
    kb_id: str,
    payload: KnowledgeBaseVideoAdd,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = get_owned_kb(db, context.user.id, kb_id)
    video = get_owned_video(db, context.user.id, payload.video_id)
    _membership, already_member = add_video(db, kb, video)
    db.commit()
    video_count = db.scalar(
        select(func.count())
        .select_from(KnowledgeBaseVideo)
        .where(KnowledgeBaseVideo.kb_id == kb.id)
    ) or 0
    return json_response(
        {
            "kb_id": kb.id,
            "video_id": video.id,
            "already_member": already_member,
            "video_count": int(video_count),
        },
        request,
        status_code=200 if already_member else 201,
    )


@router.delete("/knowledge-bases/{kb_id}/videos/{video_id}")
def delete_knowledge_base_video(
    kb_id: str,
    video_id: str,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    kb = get_owned_kb(db, context.user.id, kb_id)
    remove_video(db, kb, video_id)
    db.commit()
    return json_response(
        {"kb_id": kb.id, "video_id": video_id, "removed": True}, request
    )


@router.get("/knowledge-bases/{kb_id}/concepts")
def get_knowledge_base_concepts(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    kb = get_owned_kb(db, context.user.id, kb_id)
    cards = load_kb_cards(db, kb)
    return envelope(public_concepts(build_concepts(db, kb, cards)), request)


@router.get("/knowledge-bases/{kb_id}/graph")
def get_knowledge_base_graph(
    kb_id: str,
    request: Request,
    types: str = "video,concept",
    q: str = "",
    limit: int = 60,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    kb = get_owned_kb(db, context.user.id, kb_id)
    cards = load_kb_cards(db, kb)
    requested = {item.strip() for item in types.split(",") if item.strip()}
    allowed = {"video", "concept", "card"}
    if not requested or not requested.issubset(allowed):
        raise ApiError(400, "GRAPH_TYPES_INVALID", "图谱节点类型不合法。")
    ensure_deterministic_relations(db, kb, cards)
    db.commit()
    data = graph_data(db, kb, types=requested, q=q, limit=limit)
    return envelope(data, request)


# 导出功能


def _attachment_header(filename: str) -> str:
    """RFC 5987：中文文件名用 filename* 传 UTF-8，同时给 ASCII 回退名。"""
    encoded = quote(filename, safe="")
    return f"attachment; filename=\"knowledge-base-export\"; filename*=UTF-8''{encoded}"


def _build_export_knowledge_base(
    db: Session, kb: KnowledgeBase, owner_id: str
) -> dict[str, Any]:
    """构建知识库导出数据。"""
    cards = load_kb_cards(db, kb)
    videos = kb_videos(db, kb)
    concepts_full = build_concepts(db, kb, cards)
    concepts = public_concepts(concepts_full)

    # 补上导出需要的原始 URL 与字幕来源说明（视频列表接口不返回这两项）。
    video_rows = {
        video.id: video
        for video in db.scalars(
            select(Video).where(Video.id.in_([v["id"] for v in videos]))
        ).all()
    } if videos else {}
    for item in videos:
        row = video_rows.get(item["id"])
        item["original_url"] = row.original_url if row else ""
        item["uploader_name"] = row.uploader_name if row else None
        track = db.scalar(
            select(SubtitleTrack)
            .where(
                SubtitleTrack.video_id == item["id"],
                SubtitleTrack.owner_id == owner_id,
            )
            .order_by(SubtitleTrack.created_at.desc())
            .limit(1)
        )
        item["subtitle_source"] = {
            "type": track.source_type if track else None,
            "file_name": track.file_name if track else None,
            "track_hash": track.track_hash if track else None,
            "segment_count": track.segment_count if track else 0,
        }

    # 收集所有卡片和证据
    all_cards = []
    analyses = list(
        db.scalars(
            select(Analysis)
            .where(
                Analysis.owner_id == owner_id,
                Analysis.video_id.in_([v["id"] for v in videos]),
                Analysis.status == "published",
            )
        ).all()
    )
    analysis_by_video = {a.video_id: a for a in analyses}

    for video in videos:
        analysis = analysis_by_video.get(video["id"])
        if not analysis:
            continue
        try:
            summary = json.loads(analysis.summary_json or "{}")
        except json.JSONDecodeError:
            summary = {}

        cards = list(
            db.scalars(
                select(KnowledgeCard)
                .where(
                    KnowledgeCard.analysis_id == analysis.id,
                    KnowledgeCard.owner_id == owner_id,
                    KnowledgeCard.status != "hidden",
                )
                .order_by(KnowledgeCard.card_index.asc())
            ).all()
        )

        for card in cards:
            try:
                key_points = json.loads(card.key_points_json or "[]")
            except json.JSONDecodeError:
                key_points = []

            evidence_rows = db.execute(
                select(CardEvidence, TranscriptSegment)
                .join(
                    TranscriptSegment,
                    TranscriptSegment.id == CardEvidence.segment_id,
                )
                .where(CardEvidence.card_id == card.id)
                .order_by(TranscriptSegment.segment_index.asc())
            ).all()

            segments = []
            for evidence, segment in evidence_rows:
                track = db.get(SubtitleTrack, segment.track_id)
                video_obj = db.get(Video, track.video_id) if track else None
                segments.append(
                    {
                        "start_seconds": segment.start_seconds,
                        "end_seconds": segment.end_seconds,
                        "text": segment.normalized_text,
                        "video_title": video_obj.title if video_obj else "Unknown",
                        "original_url": video_obj.original_url if video_obj else "",
                    }
                )

            all_cards.append(
                {
                    "id": card.id,
                    "type": card.card_type,
                    "title": card.title,
                    "explanation": card.explanation,
                    "key_points": key_points,
                    "starred": card.starred,
                    "evidence": segments,
                }
            )

    # 收集关系；source_ref/target_ref 存的是规范化概念键。
    relations = []
    relation_rows = list(
        db.scalars(
            select(ConceptRelation)
            .where(
                ConceptRelation.owner_id == owner_id,
                ConceptRelation.kb_id == kb.id,
            )
            .order_by(ConceptRelation.created_at.asc())
        ).all()
    )
    concept_names = {concept["key"]: concept["name"] for concept in concepts_full}

    for rel in relation_rows:
        evidence_ids = parse_json_list(rel.evidence_card_ids)
        relations.append(
            {
                "source_concept": concept_names.get(rel.source_ref, rel.source_ref),
                "target_concept": concept_names.get(rel.target_ref, rel.target_ref),
                "relation_type": rel.relation_type,
                "origin": rel.origin,
                "status": rel.status,
                "evidence_card_id": evidence_ids[0] if evidence_ids else None,
            }
        )

    return {
        "exported_at": iso_utc(utcnow()),
        "knowledge_base": {
            "id": kb.id,
            "name": kb.name,
            "description": kb.description,
        },
        "videos": videos,
        "concepts": concepts,
        "cards": all_cards,
        "relations": relations,
    }


@router.get("/knowledge-bases/{kb_id}/export/markdown")
def export_knowledge_base_markdown(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> Response:
    """导出知识库为 Markdown 格式。"""
    kb = get_owned_kb(db, context.user.id, kb_id)
    data = _build_export_knowledge_base(db, kb, context.user.id)

    lines = [
        f"# {kb.name}",
        "",
        data["knowledge_base"]["description"]
        and f">{data['knowledge_base']['description']}"
        or "",
        "",
        f"- **导出时间：** {data['exported_at']}",
        f"- **视频数：** {len(data['videos'])}",
        f"- **卡片数：** {len(data['cards'])}",
        f"- **关系数：** {len(data['relations'])}",
        "",
        "## 视频列表",
        "",
    ]

    for v in data["videos"]:
        part_label = f"P{v['part_number']}" if v["part_number"] else "P1"
        source = v.get("subtitle_source") or {}
        source_note = (
            f"字幕来源：{source.get('type')}（{source.get('file_name')}，"
            f"{source.get('segment_count')} 段）"
            if source.get("type")
            else "尚无字幕"
        )
        lines.append(
            f"- **{v['title']}** ({part_label}) - "
            f"[{v['video_key']}]({v['original_url']})"
        )
        lines.append(f"  - {source_note}")

    lines.extend(["", "## 要点卡片", ""])

    for card in data["cards"]:
        lines.extend(
            [
                f"### {card['title']}",
                "",
                f"**类型：** {card['type']}  **星标：** {'是' if card['starred'] else '否'}",
                "",
                f"{card['explanation']}",
                "",
                "**关键词：** " + ", ".join(card["key_points"]) if card["key_points"] else "",
                "",
                "#### 证据",
                "",
            ]
        )
        for seg in card["evidence"]:
            lines.extend(
                [
                    f"- `{seg['start_seconds']:.1f}-{seg['end_seconds']:.1f}s` "
                    f"《{seg['video_title']}》 {seg['text']}",
                ]
            )
        lines.append("")

    if data["relations"]:
        lines.extend(["## 概念关系", ""])
        for rel in data["relations"]:
            lines.append(
                f"- `{rel['source_concept']}` --{rel['relation_type']}--> `{rel['target_concept']}` "
                f"({rel['origin']} / {rel['status']})"
            )

    content = "\n".join(lines)
    return Response(
        content=content,
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": _attachment_header(f"{kb.name}.md"),
        },
    )


@router.get("/knowledge-bases/{kb_id}/export/json")
def export_knowledge_base_json(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> Response:
    """导出知识库为 JSON 格式。"""
    kb = get_owned_kb(db, context.user.id, kb_id)
    data = _build_export_knowledge_base(db, kb, context.user.id)

    content = json.dumps(data, ensure_ascii=False, indent=2)
    return Response(
        content=content,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": _attachment_header(f"{kb.name}.json"),
        },
    )


# 旧版兼容（单视频导出）
