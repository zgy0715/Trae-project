"""继续看：用户看到哪了。"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from .entities import new_uuid, utcnow


class VideoProgress(Base):
    """用户看到哪了：只记录与视频绑定的播放位置，不记录观看历史。

    同一用户同一视频只有一条，播放器定期上报时覆盖旧值；
    是否“看完”由读取时按时长计算，不改写用户实际位置。
    """

    __tablename__ = "video_progress"
    __table_args__ = (
        UniqueConstraint("owner_id", "video_id", name="uq_progress_owner_video"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    video_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("videos.id", ondelete="CASCADE"), index=True
    )
    position_seconds: Mapped[float] = mapped_column(Float)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(16), default="web")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)