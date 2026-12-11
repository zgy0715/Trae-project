"""卡片分页与搜索覆盖全部资料，个人笔记可找，隐藏和其他用户不混入。"""

from conftest import login, web_headers


def test_card_catalog_filters_notes_and_pages(qa_workspace):
    ctx = qa_workspace
    card = ctx["dataset"]["os"]["card_ids"][0]
    patch = ctx["client"].patch(f"/api/v1/cards/{card}", headers=web_headers(ctx["csrf"]),
        json={"user_note": "期末考试重点", "starred": True})
    assert patch.status_code == 200
    response = ctx["client"].get("/api/v1/cards?limit=2")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["total"] == 8
    assert len(data["items"]) == 2
    assert len(ctx["client"].get("/api/v1/cards?limit=2&offset=6").json()["data"]["items"]) == 2
    search = ctx["client"].get("/api/v1/cards?q=期末考试").json()["data"]
    assert search["total"] == 1
    assert search["items"][0]["card"]["id"] == card
    assert search["items"][0]["video"]["id"] == ctx["dataset"]["os"]["video_id"]
    assert ctx["client"].get("/api/v1/cards?starred=true").json()["data"]["total"] == 1


def test_hidden_cards_and_other_users_not_in_catalog(qa_workspace, make_user):
    ctx = qa_workspace
    card = ctx["dataset"]["tcp"]["card_ids"][0]
    ctx["client"].patch(f"/api/v1/cards/{card}", headers=web_headers(ctx["csrf"]), json={"status": "hidden"})
    data = ctx["client"].get("/api/v1/cards?limit=100").json()["data"]
    assert data["total"] == 7
    assert card not in {item["card"]["id"] for item in data["items"]}
    make_user("bob")
    login(ctx["client"], "bob")
    assert ctx["client"].get("/api/v1/cards").json()["data"]["items"] == []
