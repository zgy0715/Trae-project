"""有范围、有引用的问答 API。"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from ..api.deps import AuthContext, get_db_session, require_csrf
from ..api.responses import envelope
from ..services.qa import run_qa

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
