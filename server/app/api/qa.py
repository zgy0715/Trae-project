"""有范围、有引用的问答 API。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_auth_context, get_db_session, require_csrf
from ..api.responses import envelope
from ..models import QaThread
from ..services.qa import run_qa
from ..services.qa_history import list_threads, thread_detail

router = APIRouter(tags=["qa"])


class QaScope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: str = Field(min_length=1, max_length=16)
    ids: list[str] = Field(default_factory=list)


class QaRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: QaScope
    question: str
    thread_id: str | None = Field(default=None, max_length=36)


@router.post("/qa")
def ask_question(
    payload: QaRequest,
    request: Request,
    context: AuthContext = Depends(require_csrf),
    db: Session = Depends(get_db_session),
) -> dict:
    data = run_qa(
        db,
        request.app.state.settings,
        owner_id=context.user.id,
        scope_type=payload.scope.type,
        scope_ids=payload.scope.ids,
        question=payload.question,
        thread_id=payload.thread_id,
    )
    return envelope(data, request)


@router.get("/qa/threads")
def list_qa_threads(
    request: Request,
    limit: int = 20,
    offset: int = 0,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    limit = max(1, min(limit, 100))
    offset = max(0, offset)
    items = list_threads(
        db, owner_id=context.user.id, limit=limit, offset=offset
    )
    total = (
        db.scalar(
            select(func.count(QaThread.id)).where(
                QaThread.owner_id == context.user.id
            )
        )
        or 0
    )
    return envelope(
        {"items": items, "total": total, "limit": limit, "offset": offset},
        request,
    )


@router.get("/qa/threads/{thread_id}")
def read_qa_thread(
    thread_id: str,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db_session),
) -> dict:
    return envelope(
        thread_detail(db, owner_id=context.user.id, thread_id=thread_id),
        request,
    )
