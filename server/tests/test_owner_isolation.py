"""跨用户隔离与越权矩阵。

规则：拿别人的资源 ID 访问，一律 404（不透露资源是否存在），且不得返回任何数据；
本人访问同一资源必须仍然成功，防止收口时把正常请求一起挡掉。
"""

from fastapi.testclient import TestClient

import kb_helpers
from conftest import _create_kb, login, web_headers


def _seed_two_users(client: TestClient, make_user, app):
    """alice 拥有数据和知识库；返回 bob 的会话头与 alice 的资源 ID。"""
    alice = make_user("alice")
    csrf_alice = login(client, "alice")
    dataset = kb_helpers.seed_dataset(app, alice.id)
    kb_alice = _create_kb(client, csrf_alice, "alice 的库")

    make_user("bob")
    csrf_bob = login(client, "bob")
    assert csrf_bob != csrf_alice, "两个用户的 CSRF 不应相同"

    return {
        "headers": web_headers(csrf_bob),
        "video_id": dataset["tcp"]["video_id"],
        "other_video_id": dataset["os"]["video_id"],
        "track_id": dataset["tcp"]["track_id"],
        "card_id": dataset["tcp"]["card_ids"][0],
        "kb_id": kb_alice,
    }


def test_cross_user_reads_are_404(client, make_user, app):
    ctx = _seed_two_users(client, make_user, app)
    headers = ctx["headers"]

    paths = [
        f"/api/v1/videos/{ctx['video_id']}",
        f"/api/v1/videos/{ctx['video_id']}/transcripts",
        f"/api/v1/videos/{ctx['video_id']}/learning",
        f"/api/v1/videos/{ctx['video_id']}/progress",
        f"/api/v1/transcripts/{ctx['track_id']}/segments",
        f"/api/v1/cards/{ctx['card_id']}/evidence",
        f"/api/v1/knowledge-bases/{ctx['kb_id']}",
        f"/api/v1/knowledge-bases/{ctx['kb_id']}/videos",
        f"/api/v1/knowledge-bases/{ctx['kb_id']}/graph",
        f"/api/v1/knowledge-bases/{ctx['kb_id']}/concepts",
    ]
    for path in paths:
        response = client.get(path, headers=headers)
        assert response.status_code == 404, f"GET {path} -> {response.status_code}"


def test_cross_user_writes_are_404(client, make_user, app):
    ctx = _seed_two_users(client, make_user, app)
    headers = ctx["headers"]

    assert (
        client.patch(
            f"/api/v1/cards/{ctx['card_id']}", json={"starred": True}, headers=headers
        ).status_code
        == 404
    )
    assert (
        client.patch(
            f"/api/v1/knowledge-bases/{ctx['kb_id']}",
            json={"name": "被别人改名"},
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/knowledge-bases/{ctx['kb_id']}/videos",
            json={"video_id": ctx["other_video_id"]},
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/knowledge-bases/{ctx['kb_id']}", headers=headers
        ).status_code
        == 404
    )


def test_cross_user_delete_membership_isolated(client, make_user, app):
    """A 不能通过删除成员关系影响 B 的库。"""
    ctx = _seed_two_users(client, make_user, app)
    response = client.delete(
        f"/api/v1/knowledge-bases/{ctx['kb_id']}/videos/{ctx['video_id']}",
        headers=ctx["headers"],
    )
    assert response.status_code == 404


def test_owner_still_reaches_own_resources(client, make_user, app):
    """对照组：本人访问必须 200，防止越权收口误伤。"""
    alice = make_user("alice")
    csrf = login(client, "alice")
    dataset = kb_helpers.seed_dataset(app, alice.id)
    kb_id = _create_kb(client, csrf, "alice 的库")
    headers = web_headers(csrf)

    video_id = dataset["tcp"]["video_id"]
    card_id = dataset["tcp"]["card_ids"][0]

    assert client.get(f"/api/v1/videos/{video_id}", headers=headers).status_code == 200
    assert (
        client.get(f"/api/v1/videos/{video_id}/transcripts", headers=headers).status_code
        == 200
    )
    assert (
        client.get(f"/api/v1/cards/{card_id}/evidence", headers=headers).status_code
        == 200
    )
    assert (
        client.get(f"/api/v1/knowledge-bases/{kb_id}", headers=headers).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/knowledge-bases/{kb_id}/videos",
            json={"video_id": dataset["os"]["video_id"]},
            headers=headers,
        ).status_code
        in (200, 201)
    )
