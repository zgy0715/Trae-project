import sqlite3
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config


def test_0007_upgrades_old_dirty_data_and_scopes_evidence_by_side(
    tmp_path, monkeypatch
) -> None:
    """真实跑 0006→0007，而不是只检查当前 metadata。"""
    database = tmp_path / "migration.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{database.as_posix()}")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(config, "0006_qa_llm_audit")

    with sqlite3.connect(database) as connection:
        connection.execute(
            """
            INSERT INTO cross_kb_links (
                id, owner_id, kb_a_id, kb_b_id, left_ref, right_ref,
                candidate_key, match_method, reason, score, status,
                created_at, reviewed_at
            ) VALUES (
                'broken', 'owner', 'a', 'b', 'tcp', 'tcp',
                'broken-key', 'normalized_name', '旧版异常', 1, 'pending',
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            )
            """
        )

    command.upgrade(config, "head")

    with sqlite3.connect(database) as connection:
        assert connection.execute(
            "SELECT COUNT(*) FROM cross_kb_links WHERE id = 'broken'"
        ).fetchone()[0] == 0
        connection.execute(
            """
            INSERT INTO cross_kb_links (
                id, owner_id, kb_a_id, kb_b_id, left_ref, right_ref,
                candidate_key, match_method, reason, score, status,
                created_at, reviewed_at
            ) VALUES (
                'valid', 'owner', 'a', 'b', 'tcp', 'tcp',
                'valid-key', 'normalized_name', '同一字幕两侧引用', 1, 'pending',
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            )
            """
        )
        for evidence_id, side in (("left-row", "left"), ("right-row", "right")):
            connection.execute(
                """
                INSERT INTO cross_kb_evidence (
                    id, owner_id, link_id, side, segment_id
                ) VALUES (?, 'owner', 'valid', ?, 'shared-segment')
                """,
                (evidence_id, side),
            )
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute(
                """
                INSERT INTO cross_kb_evidence (
                    id, owner_id, link_id, side, segment_id
                ) VALUES ('duplicate', 'owner', 'valid', 'left', 'shared-segment')
                """
            )
