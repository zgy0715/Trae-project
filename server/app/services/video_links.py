"""粘贴链接只建档，不访问 B 站、不批量抓字幕。"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import parse_qs, urlsplit

from sqlalchemy.orm import Session

from ..core.errors import ApiError
from ..db import get_owned_one
from ..models import Video

BV = re.compile(r"BV[0-9A-Za-z]{10}")


def preview_links(
    text: str, existing_keys: set[str] | None = None
) -> list[dict[str, Any]]:
    tokens = [item.strip("。；，、<>()[]（）") for item in re.split(r"[\s,;，；]+", text.strip()) if item]
    if not tokens:
        raise ApiError(422, "LINKS_REQUIRED", "先粘贴一个 BV 号或 B 站视频链接。")
    if len(tokens) > 100:
        raise ApiError(413, "TOO_MANY_LINKS", "每次最多导入 100 条，请分批粘贴。")
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    existing_keys = existing_keys or set()
    for number, token in enumerate(tokens, 1):
        row: dict[str, Any] = {"index": number, "input": token, "status": "invalid", "message": "请使用完整 BV 号或 B 站视频链接。"}
        bvid = None
        part = 1
        if BV.fullmatch(token):
            bvid = token
        else:
            try:
                url = urlsplit(token)
                if url.scheme != "https" or url.hostname not in {"www.bilibili.com", "bilibili.com"}:
                    raise ValueError()
                if url.username or url.password or url.port not in (None, 443):
                    raise ValueError()
                match = re.fullmatch(r"/video/(BV[0-9A-Za-z]{10})/?", url.path)
                if not match:
                    raise ValueError()
                parts = parse_qs(url.query, keep_blank_values=True).get("p", ["1"])
                if len(parts) != 1 or not re.fullmatch(r"[0-9]{1,6}", parts[0]):
                    raise ValueError()
                part = int(parts[0])
                if part < 1:
                    raise ValueError()
                bvid = match[1]
            except (ValueError, TypeError):
                if "b23.tv" in token:
                    row["message"] = "请先打开短链接，再复制地址栏里的完整视频链接。"
        if bvid:
            key = f"bilibili:{bvid}:{part}"
            in_batch = key in seen
            exists = key in existing_keys
            if in_batch:
                status, message = "duplicate", "这批输入里已包含该视频和分 P。"
            elif exists:
                # 已有视频仍允许保存到知识库，但必须提前说明不会重复建档。
                status, message = "ready", "视频库已有该视频和分 P；保存不会重复创建。"
            else:
                status, message = "ready", "可以保存；打开视频后用插件读取字幕。"
            row.update({
                "bvid": bvid, "part_number": part, "video_key": key,
                "original_url": f"https://www.bilibili.com/video/{bvid}/?p={part}",
                "status": status, "existing": exists, "message": message,
            })
            seen.add(key)
        result.append(row)
    return result


def save_links(db: Session, owner_id: str, rows: list[dict[str, Any]], kb=None) -> dict[str, Any]:
    # 复用现有建档与加入知识库规则，链接导入不覆盖已有真实标题与 URL。
    from ..api.videos import VideoCreate, placeholder_video_title, upsert_video
    from .knowledge import add_video

    created = added = 0
    for row in rows:
        if row["status"] != "ready":
            continue
        video = get_owned_one(db, Video, owner_id, Video.video_key == row["video_key"])
        is_new = video is None
        if video is None:
            video, is_new = upsert_video(db, owner_id, VideoCreate(
                platform_video_id=row["bvid"], part_key=str(row["part_number"]),
                part_number=row["part_number"], original_url=row["original_url"],
                title=placeholder_video_title(row["bvid"], row["part_number"]),
            ))
        if kb is not None:
            _, existing = add_video(db, kb, video)
            added += not existing
        created += is_new
        row.update({"video_id": video.id, "title": video.title,
            "status": "created" if is_new else "existing",
            "message": "已存进知识库，打开视频后读取字幕。" if kb is not None else "已存进视频库，打开视频后读取字幕。"})
    return {"items": rows, "created_count": created, "added_count": added}
