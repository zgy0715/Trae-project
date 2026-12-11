"""有界对话历史只辅助理解追问，不进入事实证据包。"""

from __future__ import annotations

import re

from sqlalchemy import literal_column, select
from sqlalchemy.orm import Session

from ..models import QaMessage, QaThread

HISTORY_LIMIT = 6
HISTORY_CHARS = 6000


def load_context(db: Session, owner_id: str, thread_id: str) -> list[dict[str, str]]:
    rows = db.scalars(
        select(QaMessage).join(QaThread, QaThread.id == QaMessage.thread_id)
        .where(QaThread.owner_id == owner_id, QaThread.id == thread_id,
            QaMessage.role.in_(("user", "assistant")))
        .order_by(QaMessage.created_at.desc(), literal_column("qa_messages.rowid").desc())
        .limit(HISTORY_LIMIT)
    ).all()
    remaining = HISTORY_CHARS
    selected: list[dict[str, str]] = []
    for row in rows:
        text = re.sub(r"\[[0-9]+\]", "", row.content).strip()[:min(2000, remaining)]
        if text:
            selected.append({"role": row.role, "content": text})
            remaining -= len(text)
        if remaining <= 0:
            break
    return list(reversed(selected))


def retrieval_question(question: str, history: list[dict[str, str]]) -> str:
    """独立问题不混入旧主题；有明确指代时加入最近问题帮助检索。"""
    clean = question.strip()
    followup = re.match(
        r"^(它|他们|它们|他|她|这(?:个|种|些)|那(?:个|种|些)|前(?:一个|面|者)|后者|"
        r"和前|跟前|相比|继续|再(?:说|讲|解释|举)|举个例|为什么[？?]?\s*$|为何[？?]?\s*$)", clean
    )
    if not followup or not history:
        return question
    questions = [turn["content"][:500] for turn in history if turn["role"] == "user"][-3:]
    return "\n".join([*questions, question])
