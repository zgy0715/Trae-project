"""知识库、成员关系、概念与图谱 API。"""

from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope, json_response
from ..core.errors import ApiError
from ..models import KnowledgeBaseVideo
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
    public_concepts,
    remove_video,
    update_kb,
)
from ..services.auth import add_audit
from ..services.knowledge_export import (
    attachment_header,
    build_export,
    render_markdown,
)

router = APIRouter(tags=["knowledge"])


class KnowledgeBaseCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=500)


class KnowledgeBasePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    archived: bool | None = None


class KnowledgeBaseVideoAdd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    video_id: str = Field(min_length=1, max_length=36)


@router.get("/knowledge-bases")
def get_knowledge_bases(
    request: Request,
    video_id: str | None = None,
    status: Literal["active", "archived", "all"] = "active",
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    if video_id:
        get_owned_video(db, context.user.id, video_id)
    return envelope(
        {"items": list_kbs(db, context.user.id, video_id, status=status)}, request
    )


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
    update_kb(
        db,
        kb,
        name=payload.name,
        description=payload.description,
        archived=payload.archived,
    )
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


# 导出：数据构建与渲染在 services/knowledge_export.py，这里只做鉴权与响应头。


@router.get("/knowledge-bases/{kb_id}/export/markdown")
def export_knowledge_base_markdown(
    kb_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> Response:
    """导出知识库为 Markdown 格式。"""
    kb = get_owned_kb(db, context.user.id, kb_id)
    data = build_export(db, kb, context.user.id)
    add_audit(
        db,
        context.user.id,
        "kb.exported",
        "knowledge_base",
        kb.id,
        {"format": "markdown"},
    )
    db.commit()
    return Response(
        content=render_markdown(kb, data),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": attachment_header(f"{kb.name}.md")},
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
    data = build_export(db, kb, context.user.id)
    add_audit(
        db,
        context.user.id,
        "kb.exported",
        "knowledge_base",
        kb.id,
        {"format": "json"},
    )
    db.commit()
    return Response(
        content=json.dumps(data, ensure_ascii=False, indent=2),
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": attachment_header(f"{kb.name}.json")},
    )
