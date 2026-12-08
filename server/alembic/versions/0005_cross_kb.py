"""cross knowledge base candidate links and evidence

Revision ID: 0005_cross_kb
Revises: 0004_knowledge_base
Create Date: 2026-12-08
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_cross_kb"
down_revision: Union[str, Sequence[str], None] = "0004_knowledge_base"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "cross_kb_links",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("owner_id", sa.String(length=36), nullable=False),
        sa.Column("kb_a_id", sa.String(length=36), nullable=False),
        sa.Column("kb_b_id", sa.String(length=36), nullable=False),
        sa.Column("left_ref", sa.String(length=128), nullable=False),
        sa.Column("right_ref", sa.String(length=128), nullable=False),
        sa.Column("candidate_key", sa.String(length=64), nullable=False),
        sa.Column("match_method", sa.String(length=32), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("score", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("review_note", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("reviewed_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["kb_a_id"], ["knowledge_bases.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["kb_b_id"], ["knowledge_bases.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "candidate_key", name="uq_cross_kb_candidate"),
    )
    op.create_index(
        "ix_cross_kb_links_owner_id", "cross_kb_links", ["owner_id"]
    )
    op.create_index("ix_cross_kb_links_kb_a_id", "cross_kb_links", ["kb_a_id"])
    op.create_index("ix_cross_kb_links_kb_b_id", "cross_kb_links", ["kb_b_id"])

    op.create_table(
        "cross_kb_evidence",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("owner_id", sa.String(length=36), nullable=False),
        sa.Column("link_id", sa.String(length=36), nullable=False),
        sa.Column("side", sa.String(length=8), nullable=False),
        sa.Column("card_id", sa.String(length=36), nullable=True),
        sa.Column("segment_id", sa.String(length=36), nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["link_id"], ["cross_kb_links.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["card_id"], ["knowledge_cards.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["segment_id"], ["transcript_segments.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("link_id", "segment_id", name="uq_cross_kb_evidence"),
    )
    op.create_index(
        "ix_cross_kb_evidence_owner_id", "cross_kb_evidence", ["owner_id"]
    )
    op.create_index(
        "ix_cross_kb_evidence_link_id", "cross_kb_evidence", ["link_id"]
    )
    op.create_index(
        "ix_cross_kb_evidence_segment_id", "cross_kb_evidence", ["segment_id"]
    )


def downgrade() -> None:
    op.drop_table("cross_kb_evidence")
    op.drop_table("cross_kb_links")
