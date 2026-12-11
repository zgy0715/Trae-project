"""知识库导出：Markdown 与 JSON。

从 `api/knowledge.py` 抽出的纯数据与渲染逻辑，路由层只负责鉴权与响应头，
便于单独测试导出结构，也避免 API 模块无限膨胀。
"""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import (
    Analysis,
    CardEvidence,
    ConceptRelation,
    CrossKbLink,
    KnowledgeBase,
    KnowledgeCard,
    SubtitleTrack,
    TranscriptSegment,
    Video,
    utcnow,
)
from .analysis_service import iso_utc
from .personal_cards import visible_cards
from .knowledge import (
    build_concepts,
    kb_videos,
    load_kb_cards,
    parse_json_list,
    public_concepts,
)


def attachment_header(filename: str) -> str:
    """RFC 5987：中文文件名用 filename* 传 UTF-8，同时给 ASCII 回退名。"""
    encoded = quote(filename, safe="")
    return f"attachment; filename=\"knowledge-base-export\"; filename*=UTF-8''{encoded}"


def build_export(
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

        # P0-EXPORT 要求导出导学（快速/详细总结）与章节，这里直接取自发布的分析。
        quick = summary.get("quick") if isinstance(summary.get("quick"), dict) else {}
        detailed = (
            summary.get("detailed") if isinstance(summary.get("detailed"), dict) else {}
        )
        video["quick_summary"] = {
            "headline": quick.get("headline") or "",
            "bullets": [str(item) for item in (quick.get("bullets") or [])],
            "key_terms": [str(item) for item in (quick.get("key_terms") or [])],
        }
        video["detailed_summary"] = {
            "overview": detailed.get("overview") or "",
            "chapters": [
                {
                    "index": chapter.get("index"),
                    "title": chapter.get("title") or "",
                    "summary": chapter.get("summary") or "",
                    "start_seconds": chapter.get("start_seconds"),
                    "end_seconds": chapter.get("end_seconds"),
                }
                for chapter in (detailed.get("chapters") or [])
                if isinstance(chapter, dict)
            ],
        }
        video["analysis"] = {
            "id": analysis.id,
            "model": analysis.model,
            "pipeline_version": analysis.pipeline_version,
            "published_at": iso_utc(analysis.published_at)
            if analysis.published_at
            else None,
        }

        video_obj = video_rows.get(video["id"])
        cards = visible_cards(db, video_obj) if video_obj is not None else []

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
                .where(
                    CardEvidence.card_id == card.id,
                    CardEvidence.owner_id == owner_id,
                    TranscriptSegment.owner_id == owner_id,
                )
                .order_by(TranscriptSegment.segment_index.asc())
            ).all()

            segments = []
            for evidence, segment in evidence_rows:
                track = db.get(SubtitleTrack, segment.track_id)
                video_obj = db.get(Video, track.video_id) if track else None
                segments.append(
                    {
                        "segment_id": segment.id,
                        "start_seconds": segment.start_seconds,
                        "end_seconds": segment.end_seconds,
                        "text": segment.normalized_text,
                        "video_title": video_obj.title if video_obj else "Unknown",
                        "original_url": video_obj.original_url if video_obj else "",
                        "track_id": segment.track_id,
                        "source_type": track.source_type if track else None,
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
                    "user_title": card.user_title,
                    "user_explanation": card.user_explanation,
                    "user_note": card.user_note,
                    "video_id": card.video_id,
                    "analysis_id": card.analysis_id,
                    "previous_analysis": card.analysis_id != analysis.id,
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

    # 跨库候选的审核状态：接受只连接，不合并；导出时带上以便离线复核。
    cross_kb_links = []
    for link in db.scalars(
        select(CrossKbLink)
        .where(
            CrossKbLink.owner_id == owner_id,
            (CrossKbLink.kb_a_id == kb.id) | (CrossKbLink.kb_b_id == kb.id),
        )
        .order_by(CrossKbLink.created_at.asc())
    ).all():
        other_id = link.kb_b_id if link.kb_a_id == kb.id else link.kb_a_id
        other = db.get(KnowledgeBase, other_id)
        cross_kb_links.append(
            {
                "id": link.id,
                "status": link.status,
                "match_method": link.match_method,
                "other_kb_id": other_id,
                "other_kb_name": other.name if other else "",
                "left_concept": concept_names.get(link.left_ref, link.left_ref),
                "right_concept": concept_names.get(link.right_ref, link.right_ref),
                "reason": link.reason,
                "review_note": link.review_note,
                "reviewed_at": iso_utc(link.reviewed_at) if link.reviewed_at else None,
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
        "cross_kb_links": cross_kb_links,
    }


def render_markdown(kb: KnowledgeBase, data: dict[str, Any]) -> str:
    """把导出数据渲染成 Markdown；所有时间戳都标明所属视频。"""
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

    lines.extend(["", "## 导学与章节", ""])
    has_guide = False
    for v in data["videos"]:
        quick = v.get("quick_summary") or {}
        detailed = v.get("detailed_summary") or {}
        chapters = detailed.get("chapters") or []
        if not (quick.get("headline") or quick.get("bullets") or chapters):
            continue
        has_guide = True
        lines.extend([f"### {v['title']}", ""])
        if quick.get("headline"):
            lines.append(f"**快速总结：** {quick['headline']}")
            lines.append("")
        for bullet in quick.get("bullets") or []:
            lines.append(f"- {bullet}")
        if quick.get("bullets"):
            lines.append("")
        if quick.get("key_terms"):
            lines.append("**关键词：** " + "、".join(quick["key_terms"]))
            lines.append("")
        if detailed.get("overview"):
            lines.extend(["**详细总览：**", "", detailed["overview"], ""])
        if chapters:
            lines.append("**章节：**")
            lines.append("")
            for chapter in chapters:
                start = chapter.get("start_seconds")
                end = chapter.get("end_seconds")
                span = (
                    f"`{float(start):.1f}-{float(end):.1f}s` "
                    if start is not None and end is not None
                    else ""
                )
                lines.append(f"- {span}**{chapter.get('title') or ''}**")
                if chapter.get("summary"):
                    lines.append(f"  - {chapter['summary']}")
            lines.append("")
    if not has_guide:
        lines.extend(["还没有已发布的导学或章节。", ""])

    lines.extend(["## 要点卡片", ""])

    for card in data["cards"]:
        lines.extend(
            [
                f"### {card['user_title'] if card['user_title'] is not None else card['title']}",
                "",
                f"**类型：** {card['type']}  **星标：** {'是' if card['starred'] else '否'}",
                "",
                card["user_explanation"] if card["user_explanation"] is not None else card["explanation"],
                "",
                "**关键词：** " + ", ".join(card["key_points"]) if card["key_points"] else "",
                "",
            ]
        )
        if card["previous_analysis"]:
            lines.extend(["此前保存的整理，保留原字幕证据。", ""])
        if card["user_note"]:
            lines.extend(["**我的笔记：**", "", card["user_note"], ""])
        lines.extend(["#### 证据", ""])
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

    if data["cross_kb_links"]:
        lines.extend(["", "## 跨库候选审核记录", ""])
        lines.append("接受只建立连接，不合并概念；拒绝后不再重复推荐。")
        lines.append("")
        for link in data["cross_kb_links"]:
            lines.append(
                f"- 「{link['left_concept']}」↔「{link['right_concept']}」"
                f"（与《{link['other_kb_name']}》） · 状态：{link['status']}"
                + (f" · 备注：{link['review_note']}" if link["review_note"] else "")
            )
    return "\n".join(lines)
