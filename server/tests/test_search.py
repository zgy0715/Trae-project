"""字幕搜索：owner 隔离、空查询、通配符与字段契约。"""

from fastapi.testclient import TestClient

from conftest import login
from kb_helpers import seed_dataset


def test_search_scopes_results_to_owner(client, make_user, app) -> None:
    alice = make_user("alice")
    login(client, "alice")
    alice_data = seed_dataset(app, alice.id)

    alice_hits = client.get("/api/v1/search", params={"q": "拥塞窗口"})
    assert alice_hits.status_code == 200, alice_hits.text
    alice_items = alice_hits.json()["data"]["items"]
    assert alice_items
    assert {item["video_id"] for item in alice_items} == {alice_data["tcp"]["video_id"]}
    alice_segments = {item["segment_id"] for item in alice_items}

    bob = make_user("bob")
    login(client, "bob")
    bob_data = seed_dataset(app, bob.id)

    bob_hits = client.get("/api/v1/search", params={"q": "拥塞窗口"})
    assert bob_hits.status_code == 200, bob_hits.text
    bob_items = bob_hits.json()["data"]["items"]
    assert bob_items
    assert {item["video_id"] for item in bob_items} == {bob_data["tcp"]["video_id"]}
    assert not alice_segments & {item["segment_id"] for item in bob_items}


def test_search_empty_query_and_like_escaping(client, make_user, app) -> None:
    user = make_user("alice")
    login(client, "alice")
    seed_dataset(app, user.id)

    empty = client.get("/api/v1/search", params={"q": "   "})
    assert empty.status_code == 200
    assert empty.json()["data"] == {"items": [], "total": 0, "query": "", "limit": 20}

    for wildcard in ("%", "_", "\\"):
        response = client.get("/api/v1/search", params={"q": wildcard})
        assert response.status_code == 200
        assert response.json()["data"]["items"] == []

    capped = client.get("/api/v1/search", params={"q": "进程", "limit": 999})
    assert capped.status_code == 200
    assert capped.json()["data"]["limit"] == 50


def test_search_result_contract(client, make_user, app) -> None:
    user = make_user("alice")
    login(client, "alice")
    seed_dataset(app, user.id)

    response = client.get("/api/v1/search", params={"q": "TLB", "limit": 1})
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["total"] >= 1
    item = data["items"][0]
    assert set(item) == {
        "segment_id",
        "video_id",
        "video_title",
        "part_number",
        "start_seconds",
        "end_seconds",
        "text",
    }
    assert item["text"]
    assert item["start_seconds"] < item["end_seconds"]


def test_search_requires_authentication(app) -> None:
    with TestClient(app) as anonymous:
        response = anonymous.get("/api/v1/search", params={"q": "进程"})
    assert response.status_code == 401