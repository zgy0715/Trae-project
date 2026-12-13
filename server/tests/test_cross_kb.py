"""P0-XKB：两库概念候选、双侧证据与审核。"""

from __future__ import annotations

import pytest
from sqlalchemy import func, select

from app.models import CrossKbEvidence, CrossKbLink, KnowledgeBase, utcnow
from app.services.cross_kb import _payload_crosses_videos

from conftest import login, web_headers
from test_knowledge import add_video, create_kb
from kb_helpers import seed_dataset


@pytest.fixture
def workspace(client, make_user, app):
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


def test_cross_video_payload_requires_different_videos() -> None:
    assert not _payload_crosses_videos(
        {"left": [{"video_id": "v1"}], "right": [{"video_id": "v1"}]}
    )
    assert _payload_crosses_videos(
        {"left": [{"video_id": "v1"}], "right": [{"video_id": "v1"}, {"video_id": "v2"}]}
    )


def generate(client, csrf, kb_a, kb_b):
    response = client.post(
        "/api/v1/cross-kb/candidates",
        json={"kb_a_id": kb_a, "kb_b_id": kb_b},
        headers=web_headers(csrf),
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]


def test_generates_shared_concept_with_two_sided_evidence(workspace) -> None:
    data = generate(
        workspace["client"], workspace["csrf"], workspace["kb_a"], workspace["kb_b"]
    )
    assert data["candidate_count"] >= 1
    shared = [item for item in data["items"] if item["left"]["concept_name"] == "资源分配"]
    assert shared, "两个库都提到「资源分配」，应生成候选"
    link = shared[0]
    assert link["status"] == "pending"
    assert link["match_method"] == "normalized_name"
    assert link["left"]["evidence"], "左侧必须有真实字幕证据"
    assert link["right"]["evidence"], "右侧必须有真实字幕证据"
    for side in ("left", "right"):
        for evidence in link[side]["evidence"]:
            assert evidence["segment_id"]
            assert evidence["start_seconds"] < evidence["end_seconds"]
            assert evidence["video_title"]
    # 左右按 kb id 排序，不假设哪个库在左；只要求两侧各属一库。
    assert {link["left"]["kb_name"], link["right"]["kb_name"]} == {
        "计算机网络",
        "操作系统",
    }
    assert link["left"]["kb_id"] != link["right"]["kb_id"]
    assert "不会合并概念" in link["reason"]


def test_same_video_on_both_sides_does_not_duplicate_evidence(workspace) -> None:
    """同一视频可属于多个库，但跨库候选不能拿同一视频/同一片段当两侧证据。"""
    client = workspace["client"]
    add_video(
        client,
        workspace["csrf"],
        workspace["kb_b"],
        workspace["dataset"]["tcp"]["video_id"],
    )

    data = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    assert data["candidate_count"] >= 1
    for link in data["items"]:
        left_ids = {item["segment_id"] for item in link["left"]["evidence"]}
        right_ids = {item["segment_id"] for item in link["right"]["evidence"]}
        left_videos = {item["video_id"] for item in link["left"]["evidence"]}
        right_videos = {item["video_id"] for item in link["right"]["evidence"]}
        assert not (left_ids & right_ids), "同一段字幕不能同时充当两侧证据"
        assert any(
            left_video != right_video
            for left_video in left_videos
            for right_video in right_videos
        ), "两侧必须存在不同视频的证据对"

    # 分享同一视频仍可生成候选，只要另一侧有不同视频的证据。
    link = data["items"][0]
    accepted = client.post(
        f"/api/v1/cross-kb/links/{link['id']}/review",
        json={"status": "accepted"},
        headers=web_headers(workspace["csrf"]),
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["data"]["status"] == "accepted"


def test_only_shared_video_produces_no_cross_kb_candidate(workspace) -> None:
    """两个库只共同收录同一个视频时，不生成跨库候选。"""
    client = workspace["client"]
    other = create_kb(client, workspace["csrf"], "另一个只收 TCP 的库")
    add_video(client, workspace["csrf"], other, workspace["dataset"]["tcp"]["video_id"])

    data = generate(client, workspace["csrf"], workspace["kb_a"], other)
    assert data["candidate_count"] == 0


def test_regeneration_repairs_incomplete_pending_candidate(workspace) -> None:
    """旧版本失败留下的无证据候选必须修复，不能永久卡在待审核。"""
    client = workspace["client"]
    first = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link_id = first["items"][0]["id"]
    with workspace["app"].state.session_factory() as db:
        for row in db.scalars(
            select(CrossKbEvidence).where(CrossKbEvidence.link_id == link_id)
        ).all():
            db.delete(row)
        db.commit()

    repaired = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    by_id = {item["id"]: item for item in repaired["items"]}
    assert link_id in by_id
    assert by_id[link_id]["status"] == "pending"
    assert by_id[link_id]["left"]["evidence"]
    assert by_id[link_id]["right"]["evidence"]

    accepted = client.post(
        f"/api/v1/cross-kb/links/{link_id}/review",
        json={"status": "accepted"},
        headers=web_headers(workspace["csrf"]),
    )
    assert accepted.status_code == 200, accepted.text


def test_regeneration_returns_same_links_and_keeps_status(workspace) -> None:
    client = workspace["client"]
    first = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link_id = first["items"][0]["id"]

    reviewed = client.post(
        f"/api/v1/cross-kb/links/{link_id}/review",
        json={"status": "rejected", "review_note": "同词不同义"},
        headers=web_headers(workspace["csrf"]),
    )
    assert reviewed.status_code == 200, reviewed.text
    assert reviewed.json()["data"]["status"] == "rejected"

    again = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    assert [item["id"] for item in again["items"]] == [
        item["id"] for item in first["items"]
    ], "重新生成不得创建重复候选"
    by_id = {item["id"]: item for item in again["items"]}
    assert by_id[link_id]["status"] == "rejected", "拒绝状态不得被覆盖"


def test_accept_does_not_merge_concepts(workspace) -> None:
    client = workspace["client"]
    data = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link = data["items"][0]

    accepted = client.post(
        f"/api/v1/cross-kb/links/{link['id']}/review",
        json={"status": "accepted"},
        headers=web_headers(workspace["csrf"]),
    )
    assert accepted.status_code == 200, accepted.text
    body = accepted.json()["data"]
    assert body["status"] == "accepted"
    assert "merged" not in accepted.text

    with workspace["app"].state.session_factory() as db:
        kb_a = db.get(KnowledgeBase, workspace["kb_a"])
        kb_b = db.get(KnowledgeBase, workspace["kb_b"])
        assert kb_a is not None and kb_b is not None
        names = {row.name for row in db.scalars(select(KnowledgeBase)).all()}
        assert {"计算机网络", "操作系统"} <= names, "接受候选不得重命名或合并知识库"
        link_row = db.get(CrossKbLink, link["id"])
        assert link_row is not None
        assert link_row.status == "accepted"
        assert link_row.reviewed_at is not None


def test_review_status_validation(workspace) -> None:
    client = workspace["client"]
    data = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link_id = data["items"][0]["id"]

    invalid = client.post(
        f"/api/v1/cross-kb/links/{link_id}/review",
        json={"status": "merged"},
        headers=web_headers(workspace["csrf"]),
    )
    assert invalid.status_code == 400
    assert invalid.json()["error"]["code"] == "REVIEW_STATUS_INVALID"

    later = client.post(
        f"/api/v1/cross-kb/links/{link_id}/review",
        json={"status": "later"},
        headers=web_headers(workspace["csrf"]),
    )
    assert later.status_code == 200
    assert later.json()["data"]["status"] == "later"


def test_same_kb_rejected_and_list_filters(workspace) -> None:
    client = workspace["client"]
    same = client.post(
        "/api/v1/cross-kb/candidates",
        json={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_a"]},
        headers=web_headers(workspace["csrf"]),
    )
    assert same.status_code == 400
    assert same.json()["error"]["code"] == "SCOPE_INVALID"

    generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    listed = client.get(
        "/api/v1/cross-kb/links",
        params={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_b"]},
    ).json()["data"]["items"]
    assert listed, "按两库查询应返回候选"

    pending = client.get(
        "/api/v1/cross-kb/links", params={"status": "pending"}
    ).json()["data"]["items"]
    assert all(item["status"] == "pending" for item in pending)

    # 反向传参也命中同一批候选（无序对）
    reversed_pair = client.get(
        "/api/v1/cross-kb/links",
        params={"kb_a_id": workspace["kb_b"], "kb_b_id": workspace["kb_a"]},
    ).json()["data"]["items"]
    assert {item["id"] for item in reversed_pair} == {item["id"] for item in listed}


def test_owner_isolation(client, make_user, workspace) -> None:
    data = generate(
        workspace["client"], workspace["csrf"], workspace["kb_a"], workspace["kb_b"]
    )
    link_id = data["items"][0]["id"]

    make_user("bob")
    bob = client.__class__(client.app)
    with bob:
        login(bob, "bob")
        assert bob.get(f"/api/v1/cross-kb/links/{link_id}").status_code == 404
        assert bob.get("/api/v1/cross-kb/links").json()["data"]["items"] == []
        review = bob.post(
            f"/api/v1/cross-kb/links/{link_id}/review",
            json={"status": "accepted"},
            headers=web_headers("unused"),
        )
        assert review.status_code in (403, 404)


def test_accept_requires_both_sides(workspace) -> None:
    client = workspace["client"]
    data = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link_id = data["items"][0]["id"]

    # 删掉一侧证据，模拟数据不完整
    with workspace["app"].state.session_factory() as db:
        rows = db.scalars(
            select(CrossKbEvidence).where(CrossKbEvidence.link_id == link_id)
        ).all()
        for row in rows:
            if row.side == "right":
                db.delete(row)
        db.commit()

    result = client.post(
        f"/api/v1/cross-kb/links/{link_id}/review",
        json={"status": "accepted"},
        headers=web_headers(workspace["csrf"]),
    )
    assert result.status_code == 400
    assert result.json()["error"]["code"] == "CROSS_KB_EVIDENCE_INCOMPLETE"


def test_accepted_link_appears_as_cross_kb_edge_in_graph(workspace) -> None:
    client = workspace["client"]
    data = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link = data["items"][0]

    before = client.get(
        "/api/v1/cross-kb/graph",
        params={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_b"]},
    )
    assert before.status_code == 200, before.text
    assert not [
        edge for edge in before.json()["data"]["edges"] if edge["type"] == "CROSS_KB"
    ], "待审核候选不得进入图谱"

    accepted = client.post(
        f"/api/v1/cross-kb/links/{link['id']}/review",
        json={"status": "accepted"},
        headers=web_headers(workspace["csrf"]),
    )
    assert accepted.status_code == 200

    after = client.get(
        "/api/v1/cross-kb/graph",
        params={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_b"]},
    ).json()["data"]
    cross_edges = [edge for edge in after["edges"] if edge["type"] == "CROSS_KB"]
    assert len(cross_edges) == 1, "接受后的候选应成为一条 CROSS_KB 边"
    edge = cross_edges[0]
    node_ids = {node["id"] for node in after["nodes"]}
    assert edge["source"] in node_ids and edge["target"] in node_ids
    assert edge["source"] != edge["target"], "两个概念仍是各自节点，不合并"
    assert edge["origin"] == "deterministic"
    assert edge["status"] == "accepted"
    assert edge["evidence_card_ids"], "跨库边应带双侧卡片证据"

    # 两库视频都能在同一张图里出现
    video_labels = {
        node["label"] for node in after["nodes"] if node["type"] == "video"
    }
    assert {"TCP 拥塞控制", "操作系统进程与线程"} <= video_labels


def test_rejected_link_does_not_appear_in_graph(workspace) -> None:
    client = workspace["client"]
    data = generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])
    link = data["items"][0]
    client.post(
        f"/api/v1/cross-kb/links/{link['id']}/review",
        json={"status": "rejected"},
        headers=web_headers(workspace["csrf"]),
    )
    graph = client.get(
        "/api/v1/cross-kb/graph",
        params={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_b"]},
    ).json()["data"]
    assert not [edge for edge in graph["edges"] if edge["type"] == "CROSS_KB"]


def test_cross_graph_validates_scope_and_owner(client, make_user, workspace) -> None:
    same = client.get(
        "/api/v1/cross-kb/graph",
        params={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_a"]},
    )
    assert same.status_code == 400
    assert same.json()["error"]["code"] == "SCOPE_INVALID"

    bad_type = client.get(
        "/api/v1/cross-kb/graph",
        params={
            "kb_a_id": workspace["kb_a"],
            "kb_b_id": workspace["kb_b"],
            "types": "universe",
        },
    )
    assert bad_type.status_code == 400

    make_user("bob")
    bob = client.__class__(client.app)
    with bob:
        login(bob, "bob")
        assert (
            bob.get(
                "/api/v1/cross-kb/graph",
                params={"kb_a_id": workspace["kb_a"], "kb_b_id": workspace["kb_b"]},
            ).status_code
            == 404
        )


def test_concurrent_generation_does_not_raise(workspace) -> None:
    """同一候选键被重复插入时走保存点回滚，而不是 500。"""
    from app.services.cross_kb import generate_candidates

    client = workspace["client"]
    generate(client, workspace["csrf"], workspace["kb_a"], workspace["kb_b"])

    with workspace["app"].state.session_factory() as db:
        again = generate_candidates(
            db, workspace["user"].id, workspace["kb_a"], workspace["kb_b"]
        )
        db.commit()
        assert again, "已存在的候选应被复用"
        count = db.scalar(
            select(func.count()).select_from(CrossKbLink).where(
                CrossKbLink.owner_id == workspace["user"].id
            )
        )
    assert count == len(again), "不得插入重复候选"
