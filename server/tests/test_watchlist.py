"""待看清单：加入、移除、幂等与范围隔离。"""

from conftest import extension_headers, login, pair_extension, web_headers

VIDEO = {
    "platform": "bilibili",
    "platform_video_id": "BV1GJ411x7h7",
    "part_key": "1",
    "part_number": 1,
    "title": "TCP 拥塞控制（上）",
    "uploader_name": "演示 UP",
    "original_url": "https://www.bilibili.com/video/BV1GJ411x7h7/?p=1",
}


def create_video(client, csrf) -> str:
    response = client.post("/api/v1/videos", json=VIDEO, headers=web_headers(csrf))
    assert response.status_code in (200, 201), response.text
    return response.json()["data"]["video"]["video_id"]


def test_add_list_remove_watchlist(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)

    added = client.put(
        f"/api/v1/videos/{video_id}/watchlist", headers=web_headers(csrf)
    )
    assert added.status_code == 200, added.text
    data = added.json()["data"]
    assert data["watching"] is True
    assert data["added_at"]

    listing = client.get("/api/v1/watchlist")
    assert listing.status_code == 200
    payload = listing.json()["data"]
    assert payload["total"] == 1
    item = payload["items"][0]
    assert item["id"] == video_id
    assert item["title"] == "TCP 拥塞控制（上）"
    assert item["added_at"] == data["added_at"]
    assert item["analysis_status"] == "none"
    assert item["subtitle_status"] == "missing"

    # 重复加入不改变加入时间。
    again = client.put(
        f"/api/v1/videos/{video_id}/watchlist", headers=web_headers(csrf)
    )
    assert again.status_code == 200
    assert again.json()["data"]["added_at"] == data["added_at"]
    assert client.get("/api/v1/watchlist").json()["data"]["total"] == 1

    removed = client.delete(
        f"/api/v1/videos/{video_id}/watchlist", headers=web_headers(csrf)
    )
    assert removed.status_code == 200
    assert removed.json()["data"] == {
        "video_id": video_id,
        "watching": False,
        "removed": True,
    }
    assert client.get("/api/v1/watchlist").json()["data"]["items"] == []

    twice = client.delete(
        f"/api/v1/videos/{video_id}/watchlist", headers=web_headers(csrf)
    )
    assert twice.status_code == 200
    assert twice.json()["data"]["removed"] is False


def test_watchlist_is_owner_scoped(client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    video_id = create_video(client, alice_csrf)
    client.put(f"/api/v1/videos/{video_id}/watchlist", headers=web_headers(alice_csrf))

    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        assert bob_csrf
        assert bob_client.get("/api/v1/watchlist").json()["data"]["items"] == []
        assert (
            bob_client.put(
                f"/api/v1/videos/{video_id}/watchlist",
                headers=web_headers(bob_csrf),
            ).status_code
            == 404
        )


def test_watchlist_requires_login_and_known_video(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)

    anon = client.__class__(client.app)
    with anon:
        assert anon.get("/api/v1/watchlist").status_code == 401
        assert anon.put(f"/api/v1/videos/{video_id}/watchlist").status_code == 401

    missing = client.put(
        "/api/v1/videos/does-not-exist/watchlist", headers=web_headers(csrf)
    )
    assert missing.status_code == 404


def test_extension_token_can_manage_watchlist(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    token = pair_extension(client, csrf)

    added = client.put(
        f"/api/v1/videos/{video_id}/watchlist",
        headers=extension_headers(token),
    )
    assert added.status_code == 200
    assert added.json()["data"]["watching"] is True
    items = client.get(
        "/api/v1/watchlist", headers=extension_headers(token)
    ).json()["data"]["items"]
    assert items[0]["id"] == video_id