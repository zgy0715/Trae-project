"""粘贴 BV/链接的导入预览、分 P、去重、权限与标题保留。"""

from conftest import login, web_headers
from test_video_import import VIDEOS, create_kb


def post(client, csrf, text, *, kb_id=None, preview=False):
    return client.post(
        "/api/v1/videos/link-imports" + ("/preview" if preview else ""),
        json={"text": text, "kb_id": kb_id}, headers=web_headers(csrf),
    )


def test_preview_never_writes_and_preserves_parts(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    result = post(client, csrf, "BV1GJ411x7h7\nhttps://www.bilibili.com/video/BV1GJ411x7h7?p=2\nBV1GJ411x7h7\n错误输入", preview=True)
    assert result.status_code == 200, result.text
    items = result.json()["data"]["items"]
    assert [item["status"] for item in items] == ["ready", "ready", "duplicate", "invalid"]
    assert [item["part_number"] for item in items[:2]] == [1, 2]
    assert client.get("/api/v1/videos").json()["data"]["total"] == 0


def test_import_is_idempotent_and_keeps_existing_title(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    old = client.post("/api/v1/videos", json=VIDEOS[0], headers=web_headers(csrf)).json()["data"]["video"]["video_id"]
    kb = create_kb(client, csrf)
    text = "BV1GJ411x7h7 https://www.bilibili.com/video/BV1GJ411x7h7?p=2 bad"
    first = post(client, csrf, text, kb_id=kb)
    assert first.status_code == 200, first.text
    assert first.json()["data"]["created_count"] == 1
    assert first.json()["data"]["added_count"] == 2
    second = post(client, csrf, text, kb_id=kb)
    assert second.json()["data"]["created_count"] == 0
    assert second.json()["data"]["added_count"] == 0
    assert client.get(f"/api/v1/videos/{old}").json()["data"]["title"] == VIDEOS[0]["title"]
    assert client.get(f"/api/v1/knowledge-bases/{kb}").json()["data"]["video_count"] == 2


def test_preview_flags_video_already_in_library(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    client.post("/api/v1/videos", json=VIDEOS[0], headers=web_headers(csrf))
    item = post(client, csrf, "BV1GJ411x7h7", preview=True).json()["data"]["items"][0]
    assert item["status"] == "ready"
    assert item["existing"] is True
    assert "已有" in item["message"]


def test_bad_hosts_and_part_numbers_are_reported_per_item(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    inputs = "\n".join([
        "https://evil.example/video/BV1GJ411x7h7", "https://www.bilibili.com.evil.example/video/BV1GJ411x7h7",
        "https://www.bilibili.com/video/BV1GJ411x7h7?p=0", "https://www.bilibili.com/video/BV1GJ411x7h7?p=NaN",
        "javascript:BV1GJ411x7h7", "https://b23.tv/abc", "BV1GJ411x7h7",
    ])
    data = post(client, csrf, inputs).json()["data"]
    assert [item["status"] for item in data["items"]] == ["invalid"] * 6 + ["created"]
    assert data["created_count"] == 1


def test_foreign_library_rejected_before_any_write(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    kb = create_kb(client, csrf)
    make_user("bob")
    bob = login(client, "bob")
    assert post(client, bob, "BV1GJ411x7h7", kb_id=kb).status_code == 404
    assert client.get("/api/v1/videos").json()["data"]["total"] == 0


def test_import_requires_login_and_limits_work(client, make_user):
    assert post(client, "none", "BV1GJ411x7h7").status_code == 401
    make_user("alice")
    csrf = login(client, "alice")
    assert post(client, csrf, "  ").status_code == 422
    assert post(client, csrf, "BV1GJ411x7h7 " * 101).status_code == 413
