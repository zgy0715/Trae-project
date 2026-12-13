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
    # 视频筛选条来自全量 facets，不能只包含当前页 2 张卡片涉及的视频。
    facet_videos = {facet["video_id"] for facet in data["facets"]}
    assert facet_videos == {
        ctx["dataset"]["tcp"]["video_id"],
        ctx["dataset"]["os"]["video_id"],
    }
    assert sum(facet["count"] for facet in data["facets"]) == 8
    filtered = ctx["client"].get(
        f"/api/v1/cards?video_id={ctx['dataset']['tcp']['video_id']}&limit=2"
    ).json()["data"]
    assert {facet["video_id"] for facet in filtered["facets"]} == facet_videos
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


def test_renamed_card_keeps_original_search_hits(qa_workspace):
    ctx = qa_workspace
    card_id = ctx["dataset"]["tcp"]["card_ids"][1]
    response = ctx["client"].patch(f"/api/v1/cards/{card_id}", headers=web_headers(ctx["csrf"]),
        json={"user_title": "下次再看", "user_explanation": "自己的理解", "user_note": "期末复习"})
    assert response.status_code == 200
    for keyword in ("拥塞窗口 cwnd", "下次再看", "期末复习"):
        result = ctx["client"].get("/api/v1/cards", params={"q": keyword}).json()["data"]
        assert card_id in {item["card"]["id"] for item in result["items"]}
