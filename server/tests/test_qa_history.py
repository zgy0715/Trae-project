"""对话历史：列表、详情、范围名称与范围隔离。"""

import pytest

from app.models import QaMessage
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


def ask(client, csrf, scope: dict, question: str, thread_id: str | None = None):
    body: dict = {"scope": scope, "question": question}
    if thread_id:
        body["thread_id"] = thread_id
    response = client.post("/api/v1/qa", json=body, headers=web_headers(csrf))
    assert response.status_code == 200, response.text
    return response.json()["data"]


@pytest.fixture
def workspace(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    kb_id = create_kb(client, csrf, "问答资料库")
    add_video(client, csrf, kb_id, dataset["tcp"]["video_id"])
    add_video(client, csrf, kb_id, dataset["os"]["video_id"])
    return {
        "client": client,
        "app": app,
        "csrf": csrf,
        "user": user,
        "dataset": dataset,
        "kb_id": kb_id,
        "scope": {"type": "kb", "ids": [kb_id]},
    }


def test_threads_list_shows_title_scope_and_counts(workspace) -> None:
    client = workspace["client"]
    csrf = workspace["csrf"]
    scope = workspace["scope"]

    first = ask(client, csrf, scope, "什么是拥塞窗口 cwnd？")
    second = ask(client, csrf, scope, "慢启动如何结束？")
    ask(client, csrf, scope, "那 ssthresh 呢？", first["thread_id"])

    response = client.get("/api/v1/qa/threads")
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["total"] == 2
    assert len(data["items"]) == 2

    by_id = {item["id"]: item for item in data["items"]}
    assert data["items"][0]["id"] == first["thread_id"]  # 最后有消息的排前面

    first_summary = by_id[first["thread_id"]]
    assert first_summary["title"] == "什么是拥塞窗口 cwnd？"
    assert first_summary["scope"] == {
        "type": "kb",
        "ids": [workspace["kb_id"]],
        "label": "问答资料库",
    }
    assert first_summary["message_count"] == 4
    assert first_summary["last_message_at"]

    assert by_id[second["thread_id"]]["message_count"] == 2


def test_thread_detail_returns_messages_and_citations(workspace) -> None:
    client = workspace["client"]
    csrf = workspace["csrf"]
    asked = ask(client, csrf, workspace["scope"], "什么是拥塞窗口 cwnd？")

    response = client.get(f"/api/v1/qa/threads/{asked['thread_id']}")
    assert response.status_code == 200
    detail = response.json()["data"]
    assert detail["thread"]["id"] == asked["thread_id"]
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][0]["content"] == "什么是拥塞窗口 cwnd？"
    assistant = detail["messages"][1]
    assert assistant["citations"] == asked["citations"]
    assert assistant["model"]
    assert all(item["segment_id"] for item in assistant["citations"])

    # 历史伤数据：引用不是合法 JSON 时按空列表展示，不阻塞整条历史。
    with workspace["app"].state.session_factory() as db:
        db.add(
            QaMessage(
                thread_id=asked["thread_id"],
                role="assistant",
                content="损坏的历史引用",
                citations="not-json",
            )
        )
        db.commit()
    again = client.get(f"/api/v1/qa/threads/{asked['thread_id']}")
    assert again.status_code == 200
    assert again.json()["data"]["messages"][-1]["citations"] == []


def test_history_is_owner_scoped(workspace, make_user) -> None:
    client = workspace["client"]
    asked = ask(client, workspace["csrf"], workspace["scope"], "什么是拥塞窗口 cwnd？")

    make_user("bob")
    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        assert bob_csrf
        listing = bob_client.get("/api/v1/qa/threads").json()["data"]
        assert listing["items"] == []
        assert listing["total"] == 0
        assert (
            bob_client.get(f"/api/v1/qa/threads/{asked['thread_id']}").status_code == 404
        )


def test_scope_label_after_kb_deleted(workspace) -> None:
    client = workspace["client"]
    asked = ask(client, workspace["csrf"], workspace["scope"], "什么是拥塞窗口 cwnd？")

    deleted = client.delete(
        f"/api/v1/knowledge-bases/{workspace['kb_id']}",
        headers=web_headers(workspace["csrf"]),
    )
    assert deleted.status_code == 200, deleted.text

    items = client.get("/api/v1/qa/threads").json()["data"]["items"]
    assert len(items) == 1
    assert items[0]["id"] == asked["thread_id"]
    assert items[0]["scope"]["label"] == "范围已不可用"


def test_video_scope_label_uses_video_title(workspace) -> None:
    video_id = workspace["dataset"]["tcp"]["video_id"]
    asked = ask(
        workspace["client"],
        workspace["csrf"],
        {"type": "video", "ids": [video_id]},
        "拥塞窗口是什么？",
    )
    items = workspace["client"].get("/api/v1/qa/threads").json()["data"]["items"]
    assert items[0]["id"] == asked["thread_id"]
    assert items[0]["scope"]["label"] == "TCP 拥塞控制 · P1"


def test_threads_pagination(workspace) -> None:
    client = workspace["client"]
    csrf = workspace["csrf"]
    first = ask(client, csrf, workspace["scope"], "什么是拥塞窗口 cwnd？")
    second = ask(client, csrf, workspace["scope"], "慢启动如何结束？")

    page = client.get("/api/v1/qa/threads?limit=1").json()["data"]
    assert page["total"] == 2
    assert len(page["items"]) == 1
    assert page["items"][0]["id"] == second["thread_id"]

    next_page = client.get("/api/v1/qa/threads?limit=1&offset=1").json()["data"]
    assert next_page["items"][0]["id"] == first["thread_id"]


def test_delete_thread_is_owner_scoped(workspace, make_user) -> None:
    client = workspace["client"]
    csrf = workspace["csrf"]
    answer = ask(client, csrf, workspace["scope"], "进程和线程的区别是什么？")
    thread_id = answer["thread_id"]

    deleted = client.delete(
        f"/api/v1/qa/threads/{thread_id}", headers=web_headers(csrf)
    )
    assert deleted.status_code == 204, deleted.text
    assert client.get(f"/api/v1/qa/threads/{thread_id}").status_code == 404
    assert client.delete(
        f"/api/v1/qa/threads/{thread_id}", headers=web_headers(csrf)
    ).status_code == 404

    other = ask(client, csrf, workspace["scope"], "另一个问题")
    make_user("bob")
    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        blocked = bob_client.delete(
            f"/api/v1/qa/threads/{other['thread_id']}",
            headers=web_headers(bob_csrf),
        )
        assert blocked.status_code == 404


def test_unknown_thread_is_404(workspace) -> None:
    response = workspace["client"].get("/api/v1/qa/threads/does-not-exist")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "RESOURCE_NOT_FOUND"

def test_rename_thread_is_owner_scoped(workspace, make_user) -> None:
    client = workspace["client"]
    csrf = workspace["csrf"]
    answer = ask(client, csrf, workspace["scope"], "进程和线程的区别是什么？")
    thread_id = answer["thread_id"]

    renamed = client.patch(
        f"/api/v1/qa/threads/{thread_id}",
        json={"title": "我的复习对话"},
        headers=web_headers(csrf),
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["data"]["thread"]["title"] == "我的复习对话"
    listed = client.get("/api/v1/qa/threads").json()["data"]["items"]
    assert [item["title"] for item in listed if item["id"] == thread_id] == ["我的复习对话"]

    make_user("bob")
    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        blocked = bob_client.patch(
            f"/api/v1/qa/threads/{thread_id}",
            json={"title": "越权"},
            headers=web_headers(bob_csrf),
        )
        assert blocked.status_code == 404
