"""drop redundant unique indexes

Revision ID: 0002_unique_indexes
Revises: 0001_initial
Create Date: 2026-12-07

users.username / sessions.token_hash / extension_pairings.code_hash /
extension_tokens.token_hash 在 0001 中同时建了 UNIQUE 约束和 UNIQUE 索引。
唯一约束已提供唯一性，显式唯一索引冗余；本迁移只删除显式索引。
"""

from typing import Sequence, Union

from alembic import op

revision: str = "0002_unique_indexes"
down_revision: Union[str, Sequence[str], None] = "0001_initial"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index("ix_users_username", table_name="users")
    op.drop_index("ix_sessions_token_hash", table_name="sessions")
    op.drop_index("ix_extension_pairings_code_hash", table_name="extension_pairings")
    op.drop_index("ix_extension_tokens_token_hash", table_name="extension_tokens")


def downgrade() -> None:
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.create_index(
        "ix_sessions_token_hash", "sessions", ["token_hash"], unique=True
    )
    op.create_index(
        "ix_extension_pairings_code_hash",
        "extension_pairings",
        ["code_hash"],
        unique=True,
    )
    op.create_index(
        "ix_extension_tokens_token_hash",
        "extension_tokens",
        ["token_hash"],
        unique=True,
    )
