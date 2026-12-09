"""SQLite 到干净目录的真实备份恢复回归。"""

from contextlib import closing
import sqlite3

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.db import Base
from app.main import create_app
from app.models import QaMessage, QaThread
from conftest import EXTENSION_ORIGIN, WEB_ORIGIN, login, web_headers
from kb_helpers import seed_dataset
from test_cross_kb import generate
from test_knowledge import add_video, create_kb
from test_qa import ask_api


def test_backup_restores_all_tables_and_serves_api_from_clean_directory(
    tmp_path, client, make_user, app
) -> None:
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    kb_a = create_kb(client, csrf, "恢复网络库")
    kb_b = create_kb(client, csrf, "恢复系统库")
    add_video(client, csrf, kb_a, dataset["tcp"]["video_id"])
    add_video(client, csrf, kb_a, dataset["os"]["video_id"])
    add_video(client, csrf, kb_b, dataset["os"]["video_id"])

    candidate = generate(client, csrf, kb_a, kb_b)["items"][0]
    reviewed = client.post(
        f"/api/v1/cross-kb/links/{candidate['id']}/review",
        json={"status": "accepted", "review_note": "恢复演练审核"},
        headers=web_headers(csrf),
    )
    assert reviewed.status_code == 200, reviewed.text
    answer = ask_api(client, csrf, kb_a, "什么是拥塞窗口 cwnd？")
    assert answer.status_code == 200, answer.text
    assert answer.json()["data"]["citations"]

    restore_dir = tmp_path / "clean-restore"
    restore_dir.mkdir()
    restored_database = restore_dir / "knowflow.db"
    source_database = app.state.settings.data_dir / "test.db"
    with (
        closing(sqlite3.connect(source_database)) as source,
        closing(sqlite3.connect(restored_database)) as target,
    ):
        source.backup(target)
        assert target.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        table_counts = {}
        for table in Base.metadata.tables:
            source_count = source.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            restored_count = target.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            table_counts[table] = (source_count, restored_count)
    assert table_counts
    assert all(source == restored for source, restored in table_counts.values())
    assert table_counts["knowledge_cards"][0] > 0
    assert table_counts["cross_kb_evidence"][0] > 0
    assert table_counts["qa_messages"][0] == 2

    restored_settings = Settings(
        data_dir=restore_dir,
        database_url=f"sqlite:///{restored_database.as_posix()}",
        web_origins=WEB_ORIGIN,
        extension_origins=EXTENSION_ORIGIN,
        llm_provider="fake",
        deepseek_api_key="",
    )
    restored_app = create_app(restored_settings)
    try:
        with TestClient(restored_app) as restored_client:
            restored_csrf = login(restored_client, "alice")
            listing = restored_client.get("/api/v1/videos")
            assert listing.status_code == 200, listing.text
            assert listing.json()["data"]["total"] == 2
            kbs = restored_client.get("/api/v1/knowledge-bases")
            assert kbs.status_code == 200, kbs.text
            assert {item["id"] for item in kbs.json()["data"]["items"]} == {kb_a, kb_b}

            learning = restored_client.get(
                f"/api/v1/videos/{dataset['tcp']['video_id']}/learning"
            )
            assert learning.status_code == 200, learning.text
            assert learning.json()["data"]["cards"]
            exported = restored_client.get(
                f"/api/v1/knowledge-bases/{kb_a}/export/json"
            )
            assert exported.status_code == 200, exported.text
            assert exported.json()["videos"]

        with restored_app.state.session_factory() as db:
            assert db.scalar(select(QaThread)) is not None
            messages = db.scalars(select(QaMessage).order_by(QaMessage.created_at)).all()
            assert [message.role for message in messages] == ["user", "assistant"]
            assert restored_csrf
    finally:
        restored_app.state.engine.dispose()
