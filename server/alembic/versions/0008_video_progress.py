"""add video progress for continue watching

Revision ID: 0008_video_progress
Revises: 0007_cross_kb_evidence_side
Create Date: 2026-12-10
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0008_video_progress"
down_revision: Union[str, Sequence[str], None] = "0007_cross_kb_evidence_side"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "video_progress",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("owner_id", sa.String(length=36), nullable=False),
        sa.Column("video_id", sa.String(length=36), nullable=False),
        sa.Column("position_seconds", sa.Float(), nullable=False),
        sa.Column("duration_seconds", sa.Float(), nullable=True),
        sa.Column("source", sa.String(length=16), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["video_id"], ["videos.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "video_id", name="uq_progress_owner_video"),
    )
    op.create_index("ix_video_progress_owner_id", "video_progress", ["owner_id"])
    op.create_index("ix_video_progress_video_id", "video_progress", ["video_id"])


def downgrade() -> None:
    op.drop_index("ix_video_progress_video_id", table_name="video_progress")
    op.drop_index("ix_video_progress_owner_id", table_name="video_progress")
    op.drop_table("video_progress")