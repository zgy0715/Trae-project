"""allow the same segment on both sides of a cross-kb candidate

Revision ID: 0007_cross_kb_evidence_side
Revises: 0006_qa_llm_audit
Create Date: 2026-12-09
"""

from typing import Sequence, Union

from alembic import op

revision: str = "0007_cross_kb_evidence_side"
down_revision: Union[str, Sequence[str], None] = "0006_qa_llm_audit"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 旧版本异常可能留下未审核的半成品；它们没有用户审核状态，可由下次生成重建。
    op.execute(
        """
        DELETE FROM cross_kb_links
        WHERE status = 'pending'
          AND (
            NOT EXISTS (
              SELECT 1 FROM cross_kb_evidence
              WHERE cross_kb_evidence.link_id = cross_kb_links.id
                AND cross_kb_evidence.side = 'left'
            )
            OR NOT EXISTS (
              SELECT 1 FROM cross_kb_evidence
              WHERE cross_kb_evidence.link_id = cross_kb_links.id
                AND cross_kb_evidence.side = 'right'
            )
          )
        """
    )
    with op.batch_alter_table("cross_kb_evidence", schema=None) as batch_op:
        batch_op.drop_constraint("uq_cross_kb_evidence", type_="unique")
        batch_op.create_unique_constraint(
            "uq_cross_kb_evidence", ["link_id", "side", "segment_id"]
        )


def downgrade() -> None:
    with op.batch_alter_table("cross_kb_evidence", schema=None) as batch_op:
        batch_op.drop_constraint("uq_cross_kb_evidence", type_="unique")
        batch_op.create_unique_constraint(
            "uq_cross_kb_evidence", ["link_id", "segment_id"]
        )
