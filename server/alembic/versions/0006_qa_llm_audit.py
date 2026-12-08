"""allow qa llm calls in the audit table

Revision ID: 0006_qa_llm_audit
Revises: 0005_cross_kb
Create Date: 2026-12-08
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0006_qa_llm_audit"
down_revision: Union[str, Sequence[str], None] = "0005_cross_kb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("llm_calls", schema=None) as batch_op:
        batch_op.add_column(sa.Column("qa_thread_id", sa.String(length=36), nullable=True))
        batch_op.alter_column(
            "job_id",
            existing_type=sa.String(length=36),
            nullable=True,
        )
        batch_op.create_index(
            "ix_llm_calls_qa_thread_id", ["qa_thread_id"], unique=False
        )
        batch_op.create_foreign_key(
            "fk_llm_calls_qa_thread_id",
            "qa_threads",
            ["qa_thread_id"],
            ["id"],
            ondelete="CASCADE",
        )


def downgrade() -> None:
    with op.batch_alter_table("llm_calls", schema=None) as batch_op:
        batch_op.drop_constraint("fk_llm_calls_qa_thread_id", type_="foreignkey")
        batch_op.drop_index("ix_llm_calls_qa_thread_id")
        batch_op.alter_column(
            "job_id",
            existing_type=sa.String(length=36),
            nullable=False,
        )
        batch_op.drop_column("qa_thread_id")