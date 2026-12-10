"""继续看：播放进度读写与“上次看到哪个章节”。

事实口径：
- 位置由播放器上报，服务端只按片段/时长做边界处理，不猜时间；
- 章节来自已发布分析的 summary，位置落在哪一章就返回哪一章；
- “看完”只在读取时按比例计算，不改写用户上报的位置。
"""

from __future__ import annotations

import json
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models import Video, VideoProgress, utcnow
from .analysis_service import iso_utc, published_analysis

# 低于这个秒数的上报不进入“继续看”，避免刚打开页面就留下一条空记录。
MIN_RESUME_SECONDS = 5.0
# 收尾容差：距结尾 10 秒内，或已到 90% 以上，都视为看完。
FINISH_TAIL_SECONDS = 10.0
FINISH_RATIO = 0.9


def resume_url(original_url: str, seconds: float) -> str:
    """在原视频地址上带 `t=`，让 B 站打开后直接跳到上次位置。"""
    try:
        parts = urlsplit(original_url)
    except ValueError:
        return original_url
    if not parts.scheme or not parts.netloc:
        return original_url
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["t"] = str(max(0, int(seconds)))
    return urlunsplit(
        (parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment)
    )


def is_finished(position: float, duration: float | None) -> bool:
    if not duration or duration <= 0:
        return False
    threshold = max(duration - FINISH_TAIL_SECONDS, duration * FINISH_RATIO)
    return position >= threshold


def percent_of(position: float, duration: float | None) -> float | None:
    if not duration or duration <= 0:
        return None
    return round(max(0.0, min(position / duration, 1.0)), 4)


def chapter_at(summary: dict[str, Any], position: float) -> dict[str, Any] | None:
    detailed = summary.get("detailed")
    chapters = detailed.get("chapters") if isinstance(detailed, dict) else None
    if not isinstance(chapters, list) or not chapters:
        return None
    ordered = sorted(
        (item for item in chapters if isinstance(item, dict)),
        key=lambda item: float(item.get("start_seconds") or 0),
    )
    if not ordered:
        return None
    chosen = ordered[0]
    for chapter in ordered:
        if float(chapter.get("start_seconds") or 0) <= position:
            chosen = chapter
        else:
            break
    return {
        "index": chosen.get("index"),
        "title": chosen.get("title") or "",
        "start_seconds": float(chosen.get("start_seconds") or 0),
    }


def progress_out(progress: VideoProgress) -> dict[str, Any]:
    return {
        "video_id": progress.video_id,
        "position_seconds": progress.position_seconds,
        "duration_seconds": progress.duration_seconds,
        "source": progress.source,
        "updated_at": iso_utc(progress.updated_at),
    }


def save_progress(
    db: Session,
    *,
    owner_id: str,
    video: Video,
    position_seconds: float,
    duration_seconds: float | None,
    source: str,
) -> VideoProgress:
    progress = db.scalar(
        select(VideoProgress).where(
            VideoProgress.owner_id == owner_id,
            VideoProgress.video_id == video.id,
        )
    )
    if duration_seconds is None and progress is not None:
        duration_seconds = progress.duration_seconds
    # 播放器偶尔会报出略大于时长的位置；按时长收边，不保留不可能的秒数。
    if duration_seconds is not None:
        position_seconds = min(position_seconds, duration_seconds)

    now = utcnow()
    if progress is None:
        progress = VideoProgress(
            owner_id=owner_id,
            video_id=video.id,
            position_seconds=position_seconds,
            duration_seconds=duration_seconds,
            source=source,
            updated_at=now,
        )
        db.add(progress)
        try:
            db.commit()
        except IntegrityError:
            # 两个页面同时首次上报：唯一约束冲突后改为更新已存在的那条。
            db.rollback()
            progress = db.scalar(
                select(VideoProgress).where(
                    VideoProgress.owner_id == owner_id,
                    VideoProgress.video_id == video.id,
                )
            )
            if progress is None:
                raise
            progress.position_seconds = position_seconds
            progress.duration_seconds = duration_seconds
            progress.source = source
            progress.updated_at = now
            db.commit()
    else:
        progress.position_seconds = position_seconds
        progress.duration_seconds = duration_seconds
        progress.source = source
        progress.updated_at = now
        db.commit()
    db.refresh(progress)
    return progress


def continue_items(
    db: Session,
    *,
    owner_id: str,
    limit: int = 5,
) -> list[dict[str, Any]]:
    """按最近上报倒序返回未看完的视频；每条都带可回跳的章节。"""
    rows = db.execute(
        select(VideoProgress, Video)
        .join(Video, Video.id == VideoProgress.video_id)
        .where(
            VideoProgress.owner_id == owner_id,
            Video.owner_id == owner_id,
            VideoProgress.position_seconds >= MIN_RESUME_SECONDS,
            or_(
                VideoProgress.duration_seconds.is_(None),
                VideoProgress.position_seconds < VideoProgress.duration_seconds,
            ),
        )
        .order_by(VideoProgress.updated_at.desc())
        .limit(limit * 4)
    ).all()

    items: list[dict[str, Any]] = []
    for progress, video in rows:
        if is_finished(progress.position_seconds, progress.duration_seconds):
            continue
        summary: dict[str, Any] = {}
        analysis = published_analysis(db, video.id, owner_id)
        if analysis is not None:
            try:
                summary = json.loads(analysis.summary_json or "{}")
            except json.JSONDecodeError:
                summary = {}
        items.append(
            {
                "video_id": video.id,
                "title": video.title,
                "part_number": video.part_number,
                "original_url": video.original_url,
                "resume_url": resume_url(video.original_url, progress.position_seconds),
                "position_seconds": progress.position_seconds,
                "duration_seconds": progress.duration_seconds,
                "percent": percent_of(
                    progress.position_seconds, progress.duration_seconds
                ),
                "chapter": chapter_at(summary, progress.position_seconds),
                "updated_at": iso_utc(progress.updated_at),
            }
        )
        if len(items) >= limit:
            break
    return items