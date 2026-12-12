"""按标题做的内容类型粗分。

只用于卡片库筛选与文案适配，不写入视频事实，也不影响检索范围。
分类规则保持保守：命中明确关键词才归类，否则归为 other。
"""

from __future__ import annotations

KIND_LABELS = {
    "course": "课程",
    "game": "游戏",
    "food": "美食",
    "interview": "访谈",
    "other": "其他",
}

KIND_PATTERNS: dict[str, tuple[str, ...]] = {
    "course": (
        "考研", "课程", "教程", "公开课", "复习", "期末", "数据结构", "算法",
        "计算机网络", "操作系统", "高数", "线代", "概率", "物理", "化学",
        "编程", "python", "java", "linux", "数据库", "git", "前端", "后端",
        "tcp", "http", "协议", "拥塞", "进程", "线程",
    ),
    "game": (
        "游戏", "攻略", "对战", "实况", "解说", "上分", "卡组", "阵容",
        "英雄", "王者", "原神", "崩坏", "联盟", "dota", "csgo", "我的世界",
        "忍者", "火影", "奥义", "替身", "通灵", "虚化", "加强", "赛事",
    ),
    "food": (
        "美食", "做法", "食谱", "菜谱", "烘焙", "甜点", "咖啡", "探店",
        "吃播", "厨房", "米粉", "面条", "面食", "米饭",
    ),
    "interview": (
        "访谈", "采访", "对话", "圆桌", "播客", "对谈", "发布会", "论坛",
    ),
}

KIND_PRIORITY = ("course", "game", "food", "interview")


def infer_content_kind(title: str) -> str:
    """返回 course / game / food / interview / other。"""
    folded = title.casefold()
    for kind in KIND_PRIORITY:
        if any(pattern in folded for pattern in KIND_PATTERNS[kind]):
            return kind
    return "other"


def normalize_kind(value: str) -> str:
    kind = value.strip().casefold()
    if kind == "learning":
        return "course"
    return kind if kind in KIND_LABELS else ""