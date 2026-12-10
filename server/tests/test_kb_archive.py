"""知识库归档与删除：列表筛选、恢复、删除不误伤视频与卡片。"""

from conftest import login, web_headers
from kb_helpers import seed_dataset


def create_kb(client, csrf, name: str) -> str:
    response = client.post(
        "/api/v1/knowledge-bases", json={"name": name}, headers=web_headers(csrf)
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]["id"]


def add_video(client, csrf, kb_id: str, video_id: str) -> None:
    response = client.post(
        f"/api/v1/knowledge-bases/{kb_id}/videos",
        json={"video_id": video_id},
        headers=web_headers(csrf),
    )
    assert response.status_code in (200, 201), response.text


def set_archived(client, csrf, kb_id: str, archived: bool):
    return client.patch(
        f"/api/v1/knowledge-bases/{kb_id}",
        json={"archived": archived},
        headers=web_headers(csrf),
    )


def list_status(client, status: str = "active", **params) -> list[dict]:
    query = {"status": status, **params}
    response = client.get("/api/v1/knowledge-bases", params=query)
    assert response.status_code == 200, response.text
    return response.json()["data"]["items"]


def test_archive_hides_from_default_list_and_can_restore(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    seed_dataset(app, user.id)
    active_id = create_kb(client, csrf, "在用库")
    archived_id = create_kb(client, csrf, "待归档库")

    response = set_archived(client, csrf, archived_id, True)
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["archived_at"]
    assert data["name"] == "待归档库"

    active = list_status(client)
    assert [item["id"] for item in active] == [active_id]
    archived = list_status(client, "archived")
    assert [item["id"] for item in archived] == [archived_id]
    assert archived[0]["archived_at"]

    everything = list_status(client, "all")
    assert {item["id"] for item in everything} == {active_id, archived_id}

    # 归档库仍可打开详情，不丢视频与卡片。
    detail = client.get(f"/api/v1/knowledge-bases/{archived_id}")
    assert detail.status_code == 200
    assert detail.json()["data"]["archived_at"]

    restored = set_archived(client, csrf, archived_id, False)
    assert restored.status_code == 200
    assert restored.json()["data"]["archived_at"] is None
    assert {item["id"] for item in list_status(client)} == {active_id, archived_id}


def test_archive_is_owner_scoped(client, make_user, app):
    owner = make_user("alice")
    make_user("bob")
    csrf = login(client, "alice")
    seed_dataset(app, owner.id)
    kb_id = create_kb(client, csrf, "Alice 的库")

    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        assert bob_csrf
        denied = set_archived(bob_client, bob_csrf, kb_id, True)
        assert denied.status_code == 404
        assert list_status(bob_client, "all") == []


def test_delete_archived_kb_keeps_videos_and_cards(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    kb_id = create_kb(client, csrf, "临时库")
    add_video(client, csrf, kb_id, dataset["tcp"]["video_id"])
    assert set_archived(client, csrf, kb_id, True).status_code == 200

    deleted = client.delete(
        f"/api/v1/knowledge-bases/{kb_id}", headers=web_headers(csrf)
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["data"]["detached_video_count"] == 1
    assert list_status(client, "all") == []

    # 视频与已发布分析仍保留，可以从视频库继续访问。
    videos = client.get("/api/v1/videos").json()["data"]
    assert videos["total"] >= 1
    video_id = dataset["tcp"]["video_id"]
    learning = client.get(f"/api/v1/videos/{video_id}/learning")
    assert learning.status_code == 200
    assert learning.json()["data"]["analysis"] is not None
    assert len(learning.json()["data"]["cards"]) > 0


def test_membership_list_respects_archive_status(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    video_id = dataset["tcp"]["video_id"]
    active_id = create_kb(client, csrf, "在用库")
    archived_id = create_kb(client, csrf, "已归档库")
    add_video(client, csrf, active_id, video_id)
    add_video(client, csrf, archived_id, video_id)
    assert set_archived(client, csrf, archived_id, True).status_code == 200

    default = list_status(client, "active", video_id=video_id)
    assert [item["id"] for item in default] == [active_id]
    everything = list_status(client, "all", video_id=video_id)
    assert {item["id"] for item in everything} == {active_id, archived_id}