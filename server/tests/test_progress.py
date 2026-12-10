"""继续看：进度上报、章节定位与范围隔离。"""

import json

from sqlalchemy import select

from app.models import Analysis
from app.services.progress import (
    chapter_at,
    is_finished,
    percent_of,
    resume_url,
)
from conftest import (
    extension_headers,
    login,
    pair_extension,
    web_headers,
)
from kb_helpers import seed_dataset

PLAIN_VIDEO = {
    "platform": "bilibili",
    "platform_video_id": "BV1GJ411x7h7",
    "part_key": "9",
    "part_number": 9,
    "title": "没有解析过的视频",
    "original_url": "https://www.bilibili.com/video/BV1GJ411x7h7?p=9",
}

CHAPTERS = [
    {
        "index": 1,
        "title": "拥塞从哪里来",
        "summary": "从队列与丢包讲起。",
        "start_seconds": 0.0,
        "end_seconds": 50.0,
        "evidence": [],
    },
    {
        "index": 2,
        "title": "cwnd 与慢启动",
        "summary": "讲拥塞窗口的增长。",
        "start_seconds": 60.0,
        "end_seconds": 110.0,
        "evidence": [],
    },
    {
        "index": 3,
        "title": "AIMD 与快速恢复",
        "summary": "讲窗口收缩与恢复。",
        "start_seconds": 120.0,
        "end_seconds": 170.0,
        "evidence": [],
    },
]


def set_chapters(app, video_id: str, chapters: list[dict]) -> None:
    with app.state.session_factory() as db:
        analysis = db.scalar(
            select(Analysis).where(
                Analysis.video_id == video_id,
                Analysis.status == "published",
            )
        )
        assert analysis is not None
        summary = json.loads(analysis.summary_json)
        summary["detailed"]["chapters"] = chapters
        analysis.summary_json = json.dumps(summary, ensure_ascii=False)
        db.commit()


def create_plain_video(client, csrf) -> str:
    response = client.post("/api/v1/videos", json=PLAIN_VIDEO, headers=web_headers(csrf))
    assert response.status_code == 201, response.text
    return response.json()["data"]["video"]["video_id"]


def seed_with_chapters(app, client) -> str:
    owner_id = client.get("/api/v1/auth/me").json()["data"]["user"]["id"]
    dataset = seed_dataset(app, owner_id)
    video_id = dataset["tcp"]["video_id"]
    set_chapters(app, video_id, CHAPTERS)
    return video_id


def test_progress_requires_login(client):
    response = client.put(
        "/api/v1/videos/whatever/progress", json={"position_seconds": 10}
    )
    assert response.status_code == 401


def test_progress_roundtrip_and_chapter(app, client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = seed_with_chapters(app, client)

    saved = client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 75.4, "duration_seconds": 200, "source": "extension"},
        headers=web_headers(csrf),
    )
    assert saved.status_code == 200, saved.text
    data = saved.json()["data"]
    assert data["position_seconds"] == 75.4
    assert data["duration_seconds"] == 200
    assert data["source"] == "extension"

    read = client.get(f"/api/v1/videos/{video_id}/progress")
    assert read.status_code == 200
    assert read.json()["data"]["position_seconds"] == 75.4

    listing = client.get("/api/v1/continue")
    assert listing.status_code == 200
    items = listing.json()["data"]["items"]
    assert len(items) == 1
    item = items[0]
    assert item["video_id"] == video_id
    assert item["chapter"] == {
        "index": 2,
        "title": "cwnd 与慢启动",
        "start_seconds": 60.0,
    }
    assert item["resume_url"].endswith("t=75")
    assert item["percent"] == 0.377

    # 同一视频再次上报只更新，不新增一条。
    updated = client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 130, "duration_seconds": 200},
        headers=web_headers(csrf),
    )
    assert updated.status_code == 200
    items = client.get("/api/v1/continue").json()["data"]["items"]
    assert len(items) == 1
    assert items[0]["chapter"]["title"] == "AIMD 与快速恢复"


def test_progress_is_clamped_to_duration_and_finished_items_are_hidden(
    app, client, make_user
):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = seed_with_chapters(app, client)

    saved = client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 500, "duration_seconds": 200},
        headers=web_headers(csrf),
    )
    assert saved.status_code == 200
    assert saved.json()["data"]["position_seconds"] == 200

    assert client.get("/api/v1/continue").json()["data"]["items"] == []


def test_continue_ignores_positions_below_threshold(app, client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = seed_with_chapters(app, client)

    client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 3},
        headers=web_headers(csrf),
    )
    assert client.get("/api/v1/continue").json()["data"]["items"] == []

    client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 8},
        headers=web_headers(csrf),
    )
    assert len(client.get("/api/v1/continue").json()["data"]["items"]) == 1


def test_continue_without_analysis_has_no_chapter(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_plain_video(client, csrf)

    client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 30, "duration_seconds": 120},
        headers=web_headers(csrf),
    )
    items = client.get("/api/v1/continue").json()["data"]["items"]
    assert len(items) == 1
    assert items[0]["chapter"] is None


def test_progress_is_owner_scoped(app, client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    video_id = seed_with_chapters(app, client)
    client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 40, "duration_seconds": 200},
        headers=web_headers(alice_csrf),
    )

    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        assert bob_csrf
        assert bob_client.get("/api/v1/continue").json()["data"]["items"] == []
        denied = bob_client.put(
            f"/api/v1/videos/{video_id}/progress",
            json={"position_seconds": 40},
            headers=web_headers(bob_csrf),
        )
        assert denied.status_code == 404
        assert bob_client.get(f"/api/v1/videos/{video_id}/progress").status_code == 404


def test_extension_token_can_report_progress(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_plain_video(client, csrf)
    token = pair_extension(client, csrf)

    saved = client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 12, "duration_seconds": 60, "source": "extension"},
        headers=extension_headers(token),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["data"]["position_seconds"] == 12

    items = client.get(
        "/api/v1/continue", headers=extension_headers(token)
    ).json()["data"]["items"]
    assert items[0]["video_id"] == video_id


def test_progress_validation(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_plain_video(client, csrf)

    negative = client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": -1},
        headers=web_headers(csrf),
    )
    assert negative.status_code == 422

    zero_duration = client.put(
        f"/api/v1/videos/{video_id}/progress",
        json={"position_seconds": 1, "duration_seconds": 0},
        headers=web_headers(csrf),
    )
    assert zero_duration.status_code == 422


def test_resume_url_keeps_part_and_replaces_time():
    url = resume_url("https://www.bilibili.com/video/BV1GJ411x7h7?p=2&t=10", 75.6)
    assert url == "https://www.bilibili.com/video/BV1GJ411x7h7?p=2&t=75"
    assert resume_url("https://www.bilibili.com/video/BV1GJ411x7h7", 9.2).endswith("?t=9")
    assert resume_url("not a url", 10) == "not a url"


def test_chapter_at_handles_unsorted_and_empty_chapters():
    summary = {
        "detailed": {
            "chapters": [
                {"index": 3, "title": "第三", "start_seconds": 120},
                {"index": 1, "title": "第一", "start_seconds": 0},
                {"index": 2, "title": "第二", "start_seconds": 60},
            ]
        }
    }
    assert chapter_at(summary, 0)["title"] == "第一"
    assert chapter_at(summary, 59.9)["title"] == "第一"
    assert chapter_at(summary, 60)["title"] == "第二"
    assert chapter_at(summary, 999)["title"] == "第三"
    assert chapter_at({}, 10) is None
    assert chapter_at({"detailed": {"chapters": []}}, 10) is None


def test_finished_and_percent_helpers():
    assert is_finished(1795, 1800) is True
    assert is_finished(1600, 1800) is False
    assert is_finished(500, None) is False
    assert percent_of(90, 180) == 0.5
    assert percent_of(999, 180) == 1.0
    assert percent_of(10, None) is None