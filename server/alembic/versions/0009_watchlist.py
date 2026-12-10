"""add watchlist items

Revision ID: 0009_watchlist
Revises: 0008_video_progress
Create Date: 2026-12-10
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0009_watchlist"
down_revision: Union[str, Sequence[str], None] = "0008_video_progress"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "watchlist_items",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("owner_id", sa.String(length=36), nullable=False),
        sa.Column("video_id", sa.String(length=36), nullable=False),
        sa.Column("added_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["video_id"], ["videos.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "video_id", name="uq_watchlist_owner_video"),
    )
    op.create_index("ix_watchlist_items_owner_id", "watchlist_items", ["owner_id"])
    op.create_index("ix_watchlist_items_video_id", "watchlist_items", ["video_id"])


def downgrade() -> None:
    op.drop_index("ix_watchlist_items_video_id", table_name="watchlist_items")
    op.drop_index("ix_watchlist_items_owner_id", table_name="watchlist_items")
    op.drop_table("watchlist_items")