"""add qa thread title

Revision ID: 0013_qa_thread_title
Revises: 0012_video_archive
Create Date: 2026-12-13
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0013_qa_thread_title"
down_revision: Union[str, Sequence[str], None] = "0012_video_archive"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("qa_threads", schema=None) as batch_op:
        batch_op.add_column(sa.Column("title", sa.String(length=120), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("qa_threads", schema=None) as batch_op:
        batch_op.drop_column("title")