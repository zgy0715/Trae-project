"""跨库候选：生成、查询与审核。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope, json_response
from ..services.auth import add_audit
from ..services.cross_kb import (
    generate_candidates,
    get_link,
    link_payload,
    list_links,
    review_link,
)

router = APIRouter(tags=["cross-kb"])


class CandidateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kb_a_id: str = Field(min_length=1, max_length=36)
    kb_b_id: str = Field(min_length=1, max_length=36)


class ReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str = Field(min_length=1, max_length=16)
    review_note: str | None = Field(default=None, max_length=500)


@router.post("/cross-kb/candidates", status_code=201)
def post_cross_kb_candidates(
    payload: CandidateRequest,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    links = generate_candidates(
        db, context.user.id, payload.kb_a_id, payload.kb_b_id
    )
    add_audit(
        db,
        context.user.id,
        "cross_kb.generated",
        "cross_kb_link",
        None,
        {
            "kb_a_id": payload.kb_a_id,
            "kb_b_id": payload.kb_b_id,
            "candidate_count": len(links),
        },
    )
    db.commit()
    return json_response(
        {
            "items": [link_payload(db, link) for link in links],
            "candidate_count": len(links),
        },
        request,
        status_code=201,
    )


@router.get("/cross-kb/links")
def get_cross_kb_links(
    request: Request,
    kb_a_id: str | None = None,
    kb_b_id: str | None = None,
    status: str | None = None,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    return envelope(
        {
            "items": list_links(
                db,
                context.user.id,
                kb_a_id=kb_a_id,
                kb_b_id=kb_b_id,
                status=status,
            )
        },
        request,
    )


@router.get("/cross-kb/links/{link_id}")
def get_cross_kb_link(
    link_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    link = get_link(db, context.user.id, link_id)
    return envelope(link_payload(db, link), request)


@router.post("/cross-kb/links/{link_id}/review")
def post_cross_kb_review(
    link_id: str,
    payload: ReviewRequest,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
):
    link = get_link(db, context.user.id, link_id)
    previous = link.status
    review_link(db, link, status=payload.status, note=payload.review_note)
    add_audit(
        db,
        context.user.id,
        "cross_kb.reviewed",
        "cross_kb_link",
        link.id,
        {"from": previous, "to": link.status},
    )
    db.commit()
    return json_response(link_payload(db, link), request)
