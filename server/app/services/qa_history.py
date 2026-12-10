"""对话历史：只读已落库的问答会话，不重新调用模型。

会话按最后一条消息时间倒序；标题取第一条用户提问。
范围名称在读取时按当前库/视频重新解析，已删除的范围显示为不可用。
"""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.errors import not_found
from ..models import KnowledgeBase, QaMessage, QaThread, Video
from .analysis_service import iso_utc

TITLE_LIMIT = 60
SCOPE_UNAVAILABLE = "范围已不可用"


def _clip(text: str, limit: int = TITLE_LIMIT) -> str:
    clean = " ".join(text.split())
    return clean if len(clean) <= limit else f"{clean[:limit]}…"


def _scope_ids(thread: QaThread) -> list[str]:
    try:
        value = json.loads(thread.scope_ids or "[]")
    except json.JSONDecodeError:
        return []
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, str)]


def _scope_label(db: Session, owner_id: str, scope_type: str, ids: list[str]) -> str:
    if not ids:
        return SCOPE_UNAVAILABLE
    if scope_type == "video":
        videos = {
            video.id: video
            for video in db.scalars(
                select(Video).where(Video.id.in_(ids), Video.owner_id == owner_id)
            ).all()
        }
        labels = []
        for video_id in ids:
            video = videos.get(video_id)
            if video is not None:
                part = video.part_number or video.part_key
                labels.append(f"{video.title} · P{part}")
        return " / ".join(labels) if labels else SCOPE_UNAVAILABLE
    if scope_type in ("kb", "kb_pair"):
        kbs = {
            kb.id: kb
            for kb in db.scalars(
                select(KnowledgeBase).where(
                    KnowledgeBase.id.in_(ids),
                    KnowledgeBase.owner_id == owner_id,
                )
            ).all()
        }
        names = [kbs[kb_id].name for kb_id in ids if kb_id in kbs]
        return " × ".join(names) if names else SCOPE_UNAVAILABLE
    return scope_type


def thread_summary(
    db: Session,
    owner_id: str,
    thread: QaThread,
    *,
    first_question: str | None,
    message_count: int,
    last_message_at,
) -> dict[str, Any]:
    ids = _scope_ids(thread)
    return {
        "id": thread.id,
        "title": _clip(first_question) if first_question else "（没有记录到问题）",
        "scope": {
            "type": thread.scope_type,
            "ids": ids,
            "label": _scope_label(db, owner_id, thread.scope_type, ids),
        },
        "message_count": message_count,
        "last_message_at": iso_utc(last_message_at),
        "created_at": iso_utc(thread.created_at),
    }


def list_threads(
    db: Session, *, owner_id: str, limit: int = 20, offset: int = 0
) -> list[dict[str, Any]]:
    threads = list(
        db.scalars(
            select(QaThread).where(QaThread.owner_id == owner_id)
        ).all()
    )
    if not threads:
        return []
    thread_ids = [thread.id for thread in threads]

    stats = {
        row.thread_id: row
        for row in db.execute(
            select(
                QaMessage.thread_id,
                func.count().label("message_count"),
                func.max(QaMessage.created_at).label("last_at"),
            )
            .where(QaMessage.thread_id.in_(thread_ids))
            .group_by(QaMessage.thread_id)
        ).all()
    }
    # 请求过于频繁时会话可能只有用户问题（模型失败），仍按问题展示。
    first_questions: dict[str, str] = {}
    for message in db.scalars(
        select(QaMessage)
        .where(QaMessage.thread_id.in_(thread_ids), QaMessage.role == "user")
        .order_by(QaMessage.created_at.asc())
    ).all():
        first_questions.setdefault(message.thread_id, message.content)

    rows: list[tuple[Any, dict[str, Any]]] = []
    for thread in threads:
        stat = stats.get(thread.id)
        if stat is None:
            continue
        rows.append(
            (
                stat.last_at,
                thread_summary(
                    db,
                    owner_id,
                    thread,
                    first_question=first_questions.get(thread.id),
                    message_count=stat.message_count,
                    last_message_at=stat.last_at,
                ),
            )
        )
    rows.sort(key=lambda item: item[0], reverse=True)
    return [summary for _last_at, summary in rows[offset : offset + limit]]


def _citations(raw: str) -> list[dict[str, Any]]:
    try:
        value = json.loads(raw or "[]")
    except json.JSONDecodeError:
        return []
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def thread_detail(
    db: Session, *, owner_id: str, thread_id: str
) -> dict[str, Any]:
    thread = db.scalar(
        select(QaThread).where(
            QaThread.id == thread_id,
            QaThread.owner_id == owner_id,
        )
    )
    if thread is None:
        raise not_found("问答会话不存在。")

    messages = list(
        db.scalars(
            select(QaMessage)
            .where(QaMessage.thread_id == thread.id)
            .order_by(QaMessage.created_at.asc())
        ).all()
    )
    first_question = next(
        (message.content for message in messages if message.role == "user"), None
    )
    last_at = messages[-1].created_at if messages else thread.created_at
    return {
        "thread": thread_summary(
            db,
            owner_id,
            thread,
            first_question=first_question,
            message_count=len(messages),
            last_message_at=last_at,
        ),
        "messages": [
            {
                "id": message.id,
                "role": message.role,
                "content": message.content,
                "citations": _citations(message.citations),
                "model": message.model,
                "created_at": iso_utc(message.created_at),
            }
            for message in messages
        ],
    }