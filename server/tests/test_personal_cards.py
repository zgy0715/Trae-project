"""个人整理在重新分析、导出和更换浏览器后仍然可以找回。"""

import pytest
from fastapi.testclient import TestClient

from conftest import login, web_headers
from test_analysis import create_video, run_next, submit, upload_track
from test_knowledge import add_video, create_kb


@pytest.fixture
def saved_video(client, make_user, app):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    _, segments = upload_track(client, csrf, video_id)
    assert submit(client, csrf, video_id, key="initial").status_code == 202
    assert run_next(app, segment_ids=segments)[1]
    learning = client.get(f"/api/v1/videos/{video_id}/learning").json()["data"]
    card = learning["cards"][0]
    patch = {
        "starred": True,
        "user_title": "我自己的标题",
        "user_explanation": "用我的话写下的理解",
        "user_note": "考试前记得再看这里",
    }
    response = client.patch(
        f"/api/v1/cards/{card['id']}", json=patch, headers=web_headers(csrf)
    )
    assert response.status_code == 200
    return {
        "client": client, "app": app, "csrf": csrf, "video_id": video_id,
        "segments": segments, "card": card, "patch": patch,
    }


def reanalyze(saved_video, key="again"):
    ctx = saved_video
    assert submit(ctx["client"], ctx["csrf"], ctx["video_id"], key=key).status_code == 202
    assert run_next(ctx["app"], segment_ids=ctx["segments"])[1]
    return ctx["client"].get(
        f"/api/v1/videos/{ctx['video_id']}/learning"
    ).json()["data"]


def test_personal_card_keeps_identity_and_original_evidence_after_reanalysis(saved_video):
    ctx = saved_video
    for key in ("again", "third-time"):
        result = reanalyze(ctx, key)
        saved = result["saved_cards"]
        assert [card["id"] for card in saved] == [ctx["card"]["id"]]
        assert saved[0]["evidence"] == ctx["card"]["evidence"]
        for field, value in ctx["patch"].items():
            assert saved[0][field] == value
        assert all(card["id"] != saved[0]["id"] for card in result["cards"])
        assert all(card["user_note"] is None for card in result["cards"])


def test_export_includes_original_and_personal_content_after_reanalysis(saved_video):
    ctx = saved_video
    kb_id = create_kb(ctx["client"], ctx["csrf"], "我的整理")
    add_video(ctx["client"], ctx["csrf"], kb_id, ctx["video_id"])
    reanalyze(ctx)
    data = ctx["client"].get(f"/api/v1/knowledge-bases/{kb_id}/export/json").json()
    cards = [card for card in data["cards"] if card["id"] == ctx["card"]["id"]]
    assert len(cards) == 1
    assert cards[0]["title"] == ctx["card"]["title"]
    assert cards[0]["explanation"] == ctx["card"]["explanation"]
    for field, value in ctx["patch"].items():
        assert cards[0][field] == value
    assert cards[0]["video_id"] == ctx["video_id"]
    assert cards[0]["previous_analysis"] is True
    assert {item["segment_id"] for item in cards[0]["evidence"]} == {
        item["segment_id"] for item in ctx["card"]["evidence"]
    }
    markdown = ctx["client"].get(
        f"/api/v1/knowledge-bases/{kb_id}/export/markdown"
    ).text
    assert "我自己的标题" in markdown
    assert "用我的话写下的理解" in markdown
    assert "考试前记得再看这里" in markdown


def test_hidden_cards_come_from_server_and_are_owner_scoped(saved_video, make_user):
    ctx = saved_video
    card_id = ctx["card"]["id"]
    response = ctx["client"].patch(
        f"/api/v1/cards/{card_id}", json={"status": "hidden"},
        headers=web_headers(ctx["csrf"]),
    )
    assert response.status_code == 200
    reanalyze(ctx)
    result = ctx["client"].get("/api/v1/cards/hidden?limit=1").json()["data"]
    assert result["total"] == 1
    assert result["items"][0]["card_id"] == card_id
    assert result["items"][0]["title"] == "我自己的标题"
    assert ctx["client"].get("/api/v1/cards/hidden?offset=1").json()["data"]["items"] == []
    with TestClient(ctx["app"]) as another_browser:
        login(another_browser, "alice")
        assert another_browser.get("/api/v1/cards/hidden").json()["data"]["items"][0]["card_id"] == card_id
    make_user("bob")
    login(ctx["client"], "bob")
    assert ctx["client"].get("/api/v1/cards/hidden").json()["data"]["items"] == []
    assert ctx["client"].get(f"/api/v1/cards/{card_id}/evidence").status_code == 404


def test_failed_reanalysis_keeps_personal_card_in_current_result(saved_video):
    ctx = saved_video
    assert submit(ctx["client"], ctx["csrf"], ctx["video_id"], key="failure").status_code == 202
    assert run_next(
        ctx["app"], segment_ids=ctx["segments"], errors={"quick": ["LLM_AUTH_FAILED"]}
    )[1] is False
    result = ctx["client"].get(f"/api/v1/videos/{ctx['video_id']}/learning").json()["data"]
    assert result["cards"][0]["id"] == ctx["card"]["id"]
    assert result["cards"][0]["user_note"] == ctx["patch"]["user_note"]


@pytest.mark.parametrize("field", ["starred", "status"])
def test_null_cannot_break_required_card_fields(saved_video, field):
    ctx = saved_video
    response = ctx["client"].patch(
        f"/api/v1/cards/{ctx['card']['id']}", json={field: None},
        headers=web_headers(ctx["csrf"]),
    )
    assert response.status_code == 422


def test_restoring_old_hidden_card_keeps_it_visible_without_personal_text(saved_video):
    ctx = saved_video
    old = ctx["client"].get(f"/api/v1/videos/{ctx['video_id']}/learning").json()["data"]["cards"][1]
    ctx["client"].patch(
        f"/api/v1/cards/{old['id']}", json={"status": "hidden"},
        headers=web_headers(ctx["csrf"]),
    )
    reanalyze(ctx)
    restored = ctx["client"].patch(
        f"/api/v1/cards/{old['id']}", json={"status": "published"},
        headers=web_headers(ctx["csrf"]),
    )
    assert restored.status_code == 200
    saved = ctx["client"].get(
        f"/api/v1/videos/{ctx['video_id']}/learning"
    ).json()["data"]["saved_cards"]
    assert old["id"] in {card["id"] for card in saved}
