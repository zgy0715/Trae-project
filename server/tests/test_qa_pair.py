"""P0-XKB：双库联合问答与引用归属。"""

from __future__ import annotations

import pytest

from conftest import login, web_headers
from kb_helpers import seed_dataset

from test_qa import add_video, create_kb  # noqa: F401


# --- P0-XKB：双库联合问答 -------------------------------------------------


@pytest.fixture
def pair_workspace(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    network = create_kb(client, csrf, "计算机网络")
    add_video(client, csrf, network, dataset["tcp"]["video_id"])
    system = create_kb(client, csrf, "操作系统")
    add_video(client, csrf, system, dataset["os"]["video_id"])
    return {
        "client": client,
        "app": app,
        "csrf": csrf,
        "user": user,
        "dataset": dataset,
        "kb_a": network,
        "kb_b": system,
    }


def ask_pair(client, csrf, kb_a: str, kb_b: str, question: str):
    return client.post(
        "/api/v1/qa",
        json={
            "scope": {"type": "kb_pair", "ids": [kb_a, kb_b]},
            "question": question,
        },
        headers=web_headers(csrf),
    )


def test_pair_scope_answers_with_kb_attributed_citations(pair_workspace) -> None:
    result = ask_pair(
        pair_workspace["client"],
        pair_workspace["csrf"],
        pair_workspace["kb_a"],
        pair_workspace["kb_b"],
        "拥塞窗口 cwnd 和进程资源分配分别是什么？",
    )
    assert result.status_code == 200, result.text
    data = result.json()["data"]
    assert data["refused"] is False
    assert data["citations"], "双库范围应有合法引用"
    kb_ids = {citation["kb_id"] for citation in data["citations"]}
    assert kb_ids <= {pair_workspace["kb_a"], pair_workspace["kb_b"]}
    for citation in data["citations"]:
        assert citation["video_id"]
        assert citation["start_seconds"] < citation["end_seconds"]
    assert data["evidence_count"] > 0


def test_pair_scope_covers_videos_from_both_kbs(pair_workspace) -> None:
    result = ask_pair(
        pair_workspace["client"],
        pair_workspace["csrf"],
        pair_workspace["kb_a"],
        pair_workspace["kb_b"],
        "进程和线程的区别，以及 TCP 慢启动是什么",
    )
    assert result.status_code == 200, result.text
    data = result.json()["data"]
    video_ids = {citation["video_id"] for citation in data["citations"]}
    assert video_ids <= {
        pair_workspace["dataset"]["tcp"]["video_id"],
        pair_workspace["dataset"]["os"]["video_id"],
    }
    assert data["evidence_count"] >= 2


def test_pair_scope_validation(pair_workspace) -> None:
    client = pair_workspace["client"]
    csrf = pair_workspace["csrf"]
    kb_a = pair_workspace["kb_a"]

    same = client.post(
        "/api/v1/qa",
        json={"scope": {"type": "kb_pair", "ids": [kb_a, kb_a]}, "question": "问题"},
        headers=web_headers(csrf),
    )
    assert same.status_code == 400
    assert same.json()["error"]["code"] == "SCOPE_INVALID"

    one = client.post(
        "/api/v1/qa",
        json={"scope": {"type": "kb_pair", "ids": [kb_a]}, "question": "问题"},
        headers=web_headers(csrf),
    )
    assert one.status_code == 400


def test_pair_scope_rejects_foreign_kb(pair_workspace, make_user) -> None:
    make_user("bob")
    bob = pair_workspace["client"].__class__(pair_workspace["client"].app)
    with bob:
        login(bob, "bob")
        response = bob.post(
            "/api/v1/qa",
            json={
                "scope": {
                    "type": "kb_pair",
                    "ids": [pair_workspace["kb_a"], pair_workspace["kb_b"]],
                },
                "question": "跨账号问题",
            },
            headers=web_headers("unused"),
        )
        assert response.status_code in (400, 403)
        if response.status_code == 400:
            assert response.json()["error"]["code"] == "SCOPE_INVALID"


def test_pair_scope_thread_reuse(pair_workspace) -> None:
    client = pair_workspace["client"]
    csrf = pair_workspace["csrf"]
    kb_a, kb_b = pair_workspace["kb_a"], pair_workspace["kb_b"]

    first = ask_pair(client, csrf, kb_a, kb_b, "拥塞窗口是什么？")
    thread_id = first.json()["data"]["thread_id"]
    second = client.post(
        "/api/v1/qa",
        json={
            "scope": {"type": "kb_pair", "ids": [kb_a, kb_b]},
            "question": "慢启动是什么？",
            "thread_id": thread_id,
        },
        headers=web_headers(csrf),
    )
    assert second.status_code == 200, second.text
    assert second.json()["data"]["thread_id"] == thread_id

    mismatch = client.post(
        "/api/v1/qa",
        json={
            "scope": {"type": "kb", "ids": [kb_a]},
            "question": "范围不一致",
            "thread_id": thread_id,
        },
        headers=web_headers(csrf),
    )
    assert mismatch.status_code == 400
    assert mismatch.json()["error"]["code"] == "SCOPE_INVALID"

def test_shared_video_reports_all_owning_kbs(pair_workspace) -> None:
    """同一视频同时属于两个库时，引用应列出两个库，而不是只归给第一个。"""
    client = pair_workspace["client"]
    csrf = pair_workspace["csrf"]
    kb_a, kb_b = pair_workspace["kb_a"], pair_workspace["kb_b"]
    add_video(client, csrf, kb_b, pair_workspace["dataset"]["tcp"]["video_id"])

    result = ask_pair(client, csrf, kb_a, kb_b, "拥塞窗口 cwnd 是什么？")
    assert result.status_code == 200, result.text
    data = result.json()["data"]
    assert data["citations"]
    shared = [
        citation
        for citation in data["citations"]
        if citation["video_id"] == pair_workspace["dataset"]["tcp"]["video_id"]
    ]
    assert shared, "应引用 TCP 视频"
    for citation in shared:
        assert set(citation["kb_ids"]) == {kb_a, kb_b}, "共享视频要标出两个库"
        assert citation["kb_id"] == kb_a, "kb_id 保持首个库，兼容旧字段"
