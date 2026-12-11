"""收藏夹批量导入：建档、知识库归属、幂等与范围隔离。"""

from conftest import login, web_headers

VIDEOS = [
    {
        "platform": "bilibili",
        "platform_video_id": "BV1GJ411x7h7",
        "part_key": "1",
        "part_number": 1,
        "title": "TCP 拥塞控制（上）",
        "uploader_name": "演示 UP",
        "original_url": "https://www.bilibili.com/video/BV1GJ411x7h7",
    },
    {
        "platform": "bilibili",
        "platform_video_id": "BV1xx411c7XX",
        "part_key": "1",
        "part_number": 1,
        "title": "操作系统 进程与线程",
        "uploader_name": "另一个 UP",
        "original_url": "https://www.bilibili.com/video/BV1xx411c7XX",
    },
]


def create_kb(client, csrf, name="收藏夹导入") -> str:
    response = client.post(
        "/api/v1/knowledge-bases", json={"name": name}, headers=web_headers(csrf)
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]["id"]


def import_videos(client, csrf, kb_id: str, videos=None):
    return client.post(
        "/api/v1/videos/imports",
        json={"kb_id": kb_id, "videos": VIDEOS if videos is None else videos},
        headers=web_headers(csrf),
    )


def test_import_creates_videos_and_membership(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    kb_id = create_kb(client, csrf)

    response = import_videos(client, csrf, kb_id)
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["requested"] == 2
    assert data["created_count"] == 2
    assert data["added_count"] == 2
    assert [item["is_new"] for item in data["items"]] == [True, True]
    assert [item["added_to_kb"] for item in data["items"]] == [True, True]

    videos = client.get("/api/v1/videos").json()["data"]
    assert videos["total"] == 2
    assert {item["title"] for item in videos["items"]} == {
        "TCP 拥塞控制（上）",
        "操作系统 进程与线程",
    }

    kb = client.get(f"/api/v1/knowledge-bases/{kb_id}").json()["data"]
    assert kb["video_count"] == 2
    assert {item["title"] for item in kb["videos"]} == {
        "TCP 拥塞控制（上）",
        "操作系统 进程与线程",
    }


def test_import_is_idempotent(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    kb_id = create_kb(client, csrf)

    first = import_videos(client, csrf, kb_id).json()["data"]
    second = import_videos(client, csrf, kb_id).json()["data"]

    assert second["created_count"] == 0
    assert second["added_count"] == 0
    assert all(item["is_new"] is False for item in second["items"])
    assert all(item["added_to_kb"] is False for item in second["items"])
    # 视频 id 不会因为重复导入而改变。
    assert [item["video_id"] for item in first["items"]] == [
        item["video_id"] for item in second["items"]
    ]
    assert client.get("/api/v1/videos").json()["data"]["total"] == 2
    assert client.get(f"/api/v1/knowledge-bases/{kb_id}").json()["data"]["video_count"] == 2


def test_import_existing_video_into_new_kb(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    existing = client.post(
        "/api/v1/videos", json=VIDEOS[0], headers=web_headers(csrf)
    )
    assert existing.status_code == 201
    kb_id = create_kb(client, csrf)

    data = import_videos(client, csrf, kb_id, [VIDEOS[0]]).json()["data"]
    assert data["created_count"] == 0
    assert data["added_count"] == 1
    assert data["items"][0]["is_new"] is False
    assert data["items"][0]["added_to_kb"] is True
    assert data["items"][0]["video_id"] == existing.json()["data"]["video"]["video_id"]


def test_reimport_does_not_overwrite_existing_title(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    first = client.post("/api/v1/videos", json=VIDEOS[0], headers=web_headers(csrf))
    assert first.status_code == 201
    video_id = first.json()["data"]["video"]["video_id"]

    repeated = client.post(
        "/api/v1/videos", json={**VIDEOS[0], "title": "导入标题 B"}, headers=web_headers(csrf)
    )
    assert repeated.status_code == 200
    assert repeated.json()["data"]["is_new"] is False
    assert repeated.json()["data"]["video"]["title"] == VIDEOS[0]["title"]

    kb_id = create_kb(client, csrf)
    imported = import_videos(client, csrf, kb_id, [{**VIDEOS[0], "title": "导入标题 C"}])
    assert imported.status_code == 200
    assert imported.json()["data"]["created_count"] == 0
    assert imported.json()["data"]["items"][0]["title"] == VIDEOS[0]["title"]
    assert client.get(f"/api/v1/videos/{video_id}").json()["data"]["title"] == VIDEOS[0]["title"]


def test_placeholder_title_is_upgraded_by_real_title(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    link = client.post(
        "/api/v1/videos/link-imports",
        json={"text": "BV1GJ411x7h7"},
        headers=web_headers(csrf),
    )
    assert link.status_code == 200, link.text
    video_id = link.json()["data"]["items"][0]["video_id"]
    assert "待打开视频获取标题" in link.json()["data"]["items"][0]["title"]

    upgraded = client.post("/api/v1/videos", json=VIDEOS[0], headers=web_headers(csrf))
    assert upgraded.status_code == 200
    assert upgraded.json()["data"]["video"]["video_id"] == video_id
    assert upgraded.json()["data"]["video"]["title"] == VIDEOS[0]["title"]


def test_import_same_video_twice_in_one_request(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    kb_id = create_kb(client, csrf)

    response = import_videos(client, csrf, kb_id, [VIDEOS[0], VIDEOS[0]])
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["created_count"] == 1
    assert data["added_count"] == 1
    assert data["items"][0]["added_to_kb"] is True
    assert data["items"][1]["added_to_kb"] is False
    assert client.get(f"/api/v1/knowledge-bases/{kb_id}").json()["data"]["video_count"] == 1


def test_import_into_other_users_kb_is_hidden(client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    kb_id = create_kb(client, alice_csrf, "Alice 的库")

    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        response = import_videos(bob_client, bob_csrf, kb_id)
        assert response.status_code == 404
        assert bob_client.get("/api/v1/videos").json()["data"]["total"] == 0


def test_import_requires_login(client):
    response = client.post(
        "/api/v1/videos/imports",
        json={"kb_id": "whatever", "videos": VIDEOS},
    )
    assert response.status_code == 401


def test_import_validates_payload(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    kb_id = create_kb(client, csrf)

    assert import_videos(client, csrf, kb_id, []).status_code == 422
    too_many = [VIDEOS[0]] * 51
    assert import_videos(client, csrf, kb_id, too_many).status_code == 422

    bad_bv = [{**VIDEOS[0], "platform_video_id": "not-a-bv"}]
    assert import_videos(client, csrf, kb_id, bad_bv).status_code == 422


def test_import_writes_audit(client, app, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    kb_id = create_kb(client, csrf)
    import_videos(client, csrf, kb_id, [VIDEOS[0]])

    from sqlalchemy import select

    from app.models import AuditLog

    with app.state.session_factory() as db:
        actions = list(
            db.scalars(select(AuditLog.action)).all()
        )
    assert "videos.imported" in actions