"""大于一页的资料：计数、筛选、翻页、查询量与 owner 隔离。"""

from datetime import timedelta

import pytest
from sqlalchemy import event

from app.models import QaMessage, QaThread, Video, WatchlistItem, utcnow
from conftest import login


@pytest.fixture
def large_library(client, app, make_user):
    user = make_user("alice")
    login(client, "alice")
    now = utcnow()
    ids = []
    with app.state.session_factory() as db:
        for index in range(105):
            video = Video(owner_id=user.id, platform="bilibili", bvid=f"BVTEST{index:06d}",
                part_key="1", part_number=1, video_key=f"bilibili:BVTEST{index:06d}:1",
                title=f"我的视频 {index:03d}", original_url=f"https://www.bilibili.com/video/BVTEST{index:06d}",
                created_at=now + timedelta(seconds=index))
            db.add(video)
            db.flush()
            ids.append(video.id)
        db.add(WatchlistItem(owner_id=user.id, video_id=ids[0]))
        for index in range(55):
            thread = QaThread(owner_id=user.id, scope_type="video", scope_ids='["' + ids[0] + '"]')
            db.add(thread)
            db.flush()
            db.add(QaMessage(thread_id=thread.id, role="user", content=f"问题 {index}",
                created_at=now + timedelta(seconds=index)))
        db.commit()
    return {"user": user, "ids": ids, "client": client, "app": app}


def test_video_pages_report_global_counts_and_reach_oldest(large_library):
    client = large_library["client"]
    first = client.get("/api/v1/videos?limit=100").json()["data"]
    second = client.get("/api/v1/videos?limit=100&offset=100").json()["data"]
    assert first["total"] == second["total"] == 105
    assert len(second["items"]) == 5
    assert second["items"][-1]["id"] == large_library["ids"][0]
    assert first["counts"]["all"] == 105
    assert first["counts"]["watchlist"] == 1
    assert first["counts"]["no_subtitle"] == 105
    state = client.get(f"/api/v1/videos/{large_library['ids'][0]}").json()["data"]["state"]
    assert state["id"] == large_library["ids"][0]
    assert state["analysis_status"] == "none"


def test_filter_applies_before_pagination(large_library):
    client = large_library["client"]
    result = client.get("/api/v1/videos?limit=1&filter=watchlist").json()["data"]
    assert result["total"] == 1
    assert result["items"][0]["id"] == large_library["ids"][0]
    assert client.get("/api/v1/videos?filter=no_subtitle&offset=104").json()["data"]["items"]


def test_page_queries_do_not_build_every_other_video(large_library):
    statements = []
    engine = large_library["app"].state.engine

    def capture(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        response = large_library["client"].get("/api/v1/videos?limit=5")
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert response.status_code == 200
    assert len(statements) < 50, "读取一小页不应为所有 105 个视频逐个构建详情"


def test_overview_counts_all_and_does_not_cross_users(large_library, make_user):
    client = large_library["client"]
    overview = client.get("/api/v1/library/overview")
    assert overview.status_code == 200
    assert overview.json()["data"]["videos"] == 105
    assert overview.json()["data"]["watchlist"] == 1
    make_user("bob")
    login(client, "bob")
    assert client.get("/api/v1/library/overview").json()["data"]["videos"] == 0
    assert client.get("/api/v1/videos?filter=watchlist").json()["data"]["total"] == 0


def test_conversation_pages_reach_55th_without_building_all(large_library):
    client = large_library["client"]
    first = client.get("/api/v1/qa/threads?limit=50").json()["data"]
    last = client.get("/api/v1/qa/threads?limit=50&offset=50").json()["data"]
    assert first["total"] == last["total"] == 55
    assert len(last["items"]) == 5
    assert last["items"][-1]["title"] == "问题 0"


def test_video_list_sorts_and_filters_by_knowledge_base(qa_workspace) -> None:
    ctx = qa_workspace
    sorted_page = ctx["client"].get("/api/v1/videos", params={"sort": "title"}).json()["data"]
    titles = [item["title"] for item in sorted_page["items"]]
    assert titles == sorted(titles)

    filtered = ctx["client"].get(
        "/api/v1/videos", params={"kb_id": ctx["kb_id"]}
    ).json()["data"]
    assert {item["id"] for item in filtered["items"]} == {
        ctx["dataset"]["tcp"]["video_id"],
        ctx["dataset"]["os"]["video_id"],
    }
    assert all(item["kb_names"] for item in filtered["items"])
