"""任务 KB-1：知识库 CRUD、成员关系、概念与图谱。"""

from __future__ import annotations

import json

import pytest
from sqlalchemy import func, select

from app.models import (
    Analysis,
    ConceptRelation,
    KnowledgeBase,
    KnowledgeBaseVideo,
    KnowledgeCard,
    SubtitleTrack,
    Video,
)
from app.services.knowledge import concept_key

from conftest import login, web_headers
from kb_helpers import seed_dataset


def create_kb(client, csrf, name: str, description: str | None = None) -> str:
    response = client.post(
        "/api/v1/knowledge-bases",
        json={"name": name, "description": description},
        headers=web_headers(csrf),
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


@pytest.fixture
def workspace(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    return {
        "client": client,
        "app": app,
        "csrf": csrf,
        "user": user,
        "dataset": dataset,
    }


def test_create_list_and_detail(client, make_user, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "计算机网络", "网络课程")
    listing = client.get("/api/v1/knowledge-bases").json()["data"]["items"]
    assert len(listing) == 1
    item = listing[0]
    assert item["id"] == kb_id
    assert item["name"] == "计算机网络"
    assert item["description"] == "网络课程"
    assert item["video_count"] == 0
    assert item["card_count"] == 0

    detail = client.get(f"/api/v1/knowledge-bases/{kb_id}").json()["data"]
    assert detail["videos"] == []
    assert detail["concepts"] == []


def test_duplicate_name_and_rename_conflicts(client, workspace) -> None:
    csrf = workspace["csrf"]
    create_kb(client, csrf, "计算机网络")
    duplicate = client.post(
        "/api/v1/knowledge-bases",
        json={"name": "计算机网络"},
        headers=web_headers(csrf),
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "KB_NAME_TAKEN"

    second = create_kb(client, csrf, "操作系统")
    conflict = client.patch(
        f"/api/v1/knowledge-bases/{second}",
        json={"name": "计算机网络"},
        headers=web_headers(csrf),
    )
    assert conflict.status_code == 409
    renamed = client.patch(
        f"/api/v1/knowledge-bases/{second}",
        json={"name": "操作系统原理", "description": "进程与线程"},
        headers=web_headers(csrf),
    )
    assert renamed.status_code == 200
    assert renamed.json()["data"]["name"] == "操作系统原理"
    assert renamed.json()["data"]["description"] == "进程与线程"


def test_membership_is_idempotent_and_shared_across_kbs(client, workspace) -> None:
    csrf = workspace["csrf"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    kb_a = create_kb(client, csrf, "网络")
    kb_b = create_kb(client, csrf, "复习")

    first = client.post(
        f"/api/v1/knowledge-bases/{kb_a}/videos",
        json={"video_id": tcp_id},
        headers=web_headers(csrf),
    )
    assert first.status_code == 201
    assert first.json()["data"]["already_member"] is False
    repeated = client.post(
        f"/api/v1/knowledge-bases/{kb_a}/videos",
        json={"video_id": tcp_id},
        headers=web_headers(csrf),
    )
    assert repeated.status_code == 200
    assert repeated.json()["data"]["already_member"] is True

    add_video(client, csrf, kb_b, tcp_id)
    with workspace["app"].state.session_factory() as db:
        assert (
            db.scalar(
                select(func.count())
                .select_from(Video)
                .where(Video.id == tcp_id)
            )
            == 1
        )
        assert (
            db.scalar(
                select(func.count())
                .select_from(SubtitleTrack)
                .where(SubtitleTrack.video_id == tcp_id)
            )
            == 1
        )
        assert (
            db.scalar(
                select(func.count())
                .select_from(KnowledgeBaseVideo)
                .where(KnowledgeBaseVideo.video_id == tcp_id)
            )
            == 2
        )

    removed = client.delete(
        f"/api/v1/knowledge-bases/{kb_a}/videos/{tcp_id}",
        headers=web_headers(csrf),
    )
    assert removed.status_code == 200
    assert removed.json()["data"]["removed"] is True
    kb_a_videos = client.get(f"/api/v1/knowledge-bases/{kb_a}/videos").json()["data"]
    assert kb_a_videos == []
    kb_b_videos = client.get(f"/api/v1/knowledge-bases/{kb_b}/videos").json()["data"]
    assert [item["id"] for item in kb_b_videos] == [tcp_id]


def test_list_filter_by_video_id(client, workspace) -> None:
    csrf = workspace["csrf"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    os_id = workspace["dataset"]["os"]["video_id"]
    kb_a = create_kb(client, csrf, "网络")
    kb_b = create_kb(client, csrf, "系统")
    add_video(client, csrf, kb_a, tcp_id)
    add_video(client, csrf, kb_a, os_id)
    add_video(client, csrf, kb_b, tcp_id)

    filtered = client.get(
        f"/api/v1/knowledge-bases?video_id={tcp_id}"
    ).json()["data"]["items"]
    assert {item["id"] for item in filtered} == {kb_a, kb_b}
    for item in filtered:
        assert item["video_count"] == (2 if item["id"] == kb_a else 1)
        assert item["card_count"] == (8 if item["id"] == kb_a else 5)


def test_delete_kb_keeps_videos_and_analyses(client, workspace) -> None:
    csrf = workspace["csrf"]
    app = workspace["app"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    os_id = workspace["dataset"]["os"]["video_id"]
    kb_id = create_kb(client, csrf, "临时库")
    add_video(client, csrf, kb_id, tcp_id)
    add_video(client, csrf, kb_id, os_id)

    with app.state.session_factory() as db:
        cards_before = db.scalar(select(func.count()).select_from(KnowledgeCard))
        analyses_before = db.scalar(select(func.count()).select_from(Analysis))

    response = client.delete(
        f"/api/v1/knowledge-bases/{kb_id}", headers=web_headers(csrf)
    )
    assert response.status_code == 200
    assert response.json()["data"]["detached_video_count"] == 2
    assert client.get(f"/api/v1/knowledge-bases/{kb_id}").status_code == 404
    assert client.get(f"/api/v1/videos/{tcp_id}").status_code == 200
    learning = client.get(f"/api/v1/videos/{tcp_id}/learning").json()["data"]
    assert learning["analysis"] is not None
    with app.state.session_factory() as db:
        assert db.scalar(select(func.count()).select_from(KnowledgeCard)) == cards_before
        assert db.scalar(select(func.count()).select_from(Analysis)) == analyses_before
        assert db.scalar(select(func.count()).select_from(KnowledgeBase)) == 0


def test_cross_owner_kb_operations_return_404(client, make_user, workspace) -> None:
    csrf = workspace["csrf"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    kb_id = create_kb(client, csrf, "私密库")
    add_video(client, csrf, kb_id, tcp_id)

    make_user("bob")
    bob = client.__class__(client.app)
    with bob:
        bob_csrf = login(bob, "bob")
        headers = web_headers(bob_csrf)
        assert bob.get(f"/api/v1/knowledge-bases/{kb_id}").status_code == 404
        assert (
            bob.patch(
                f"/api/v1/knowledge-bases/{kb_id}",
                json={"name": "偷改"},
                headers=headers,
            ).status_code
            == 404
        )
        assert (
            bob.delete(
                f"/api/v1/knowledge-bases/{kb_id}", headers=headers
            ).status_code
            == 404
        )
        bob_kb = create_kb(bob, bob_csrf, "bob 的库")
        assert (
            bob.post(
                f"/api/v1/knowledge-bases/{bob_kb}/videos",
                json={"video_id": tcp_id},
                headers=headers,
            ).status_code
            == 404
        )
        assert (
            bob.delete(
                f"/api/v1/knowledge-bases/{bob_kb}/videos/{tcp_id}",
                headers=headers,
            ).status_code
            == 404
        )
        assert bob.get(f"/api/v1/knowledge-bases?video_id={tcp_id}").status_code == 404


def test_concepts_aggregate_shared_term(client, workspace) -> None:
    csrf = workspace["csrf"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    os_id = workspace["dataset"]["os"]["video_id"]
    kb_id = create_kb(client, csrf, "共享概念")
    add_video(client, csrf, kb_id, tcp_id)
    add_video(client, csrf, kb_id, os_id)

    detail = client.get(f"/api/v1/knowledge-bases/{kb_id}").json()["data"]
    concepts = {item["name"]: item for item in detail["concepts"]}
    assert "资源分配" in concepts
    assert concepts["资源分配"]["video_count"] == 2
    assert concepts["资源分配"]["card_count"] >= 2
    assert detail["card_count"] == 8
    assert len(detail["videos"]) == 2


def test_graph_default_hides_cards_and_expand_adds_them(client, workspace) -> None:
    csrf = workspace["csrf"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    os_id = workspace["dataset"]["os"]["video_id"]
    kb_id = create_kb(client, csrf, "图谱库")
    add_video(client, csrf, kb_id, tcp_id)
    add_video(client, csrf, kb_id, os_id)

    default = client.get(f"/api/v1/knowledge-bases/{kb_id}/graph").json()["data"]
    node_types = {node["type"] for node in default["nodes"]}
    assert node_types == {"video", "concept"}
    assert len([node for node in default["nodes"] if node["type"] == "video"]) == 2
    assert any(
        node["type"] == "concept" and node["label"] == "资源分配" and node["video_count"] == 2
        for node in default["nodes"]
    )
    shared = next(node for node in default["nodes"] if node.get("label") == "资源分配")
    assert len(shared["evidence_card_ids"]) == 2
    assert all(node["evidence_card_ids"] for node in default["nodes"])
    assert all(edge["origin"] == "deterministic" for edge in default["edges"])
    assert all(edge["evidence_card_ids"] for edge in default["edges"])

    expanded = client.get(
        f"/api/v1/knowledge-bases/{kb_id}/graph",
        params={"types": "video,concept,card"},
    ).json()["data"]
    card_nodes = [node for node in expanded["nodes"] if node["type"] == "card"]
    assert len(card_nodes) == 8
    edge_types = {edge["type"] for edge in expanded["edges"]}
    assert "EVIDENCED_BY" in edge_types
    assert "MENTIONS" in edge_types


def test_graph_includes_proposed_dashed_edge_and_truncates(client, workspace) -> None:
    csrf = workspace["csrf"]
    app = workspace["app"]
    tcp_id = workspace["dataset"]["tcp"]["video_id"]
    os_id = workspace["dataset"]["os"]["video_id"]
    kb_id = create_kb(client, csrf, "提议边")
    add_video(client, csrf, kb_id, tcp_id)
    add_video(client, csrf, kb_id, os_id)
    client.get(f"/api/v1/knowledge-bases/{kb_id}")

    with app.state.session_factory() as db:
        db.add(
            ConceptRelation(
                owner_id=workspace["user"].id,
                kb_id=kb_id,
                source_kind="concept",
                target_kind="concept",
                source_ref=concept_key("资源分配"),
                target_ref=concept_key("cwnd"),
                relation_type="RELATED_TO",
                origin="proposed",
                status="proposed",
                evidence_card_ids=json.dumps(
                    [workspace["dataset"]["tcp"]["card_ids"][0]], ensure_ascii=False
                ),
            )
        )
        db.commit()

    graph = client.get(f"/api/v1/knowledge-bases/{kb_id}/graph").json()["data"]
    proposed = [edge for edge in graph["edges"] if edge["origin"] == "proposed"]
    assert len(proposed) == 1
    assert proposed[0]["type"] == "RELATED_TO"
    assert proposed[0]["status"] == "proposed"

    truncated = client.get(
        f"/api/v1/knowledge-bases/{kb_id}/graph",
        params={"limit": 2},
    ).json()["data"]
    assert truncated["truncated"] is True
    assert truncated["total_nodes"] > 2
    assert len(truncated["nodes"]) == 2


def test_empty_kb_graph_and_owner_filter(client, make_user, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "空库")
    graph = client.get(f"/api/v1/knowledge-bases/{kb_id}/graph").json()["data"]
    assert graph["nodes"] == []
    assert graph["edges"] == []
    assert graph["truncated"] is False

    make_user("bob")
    bob = client.__class__(client.app)
    with bob:
        login(bob, "bob")
        assert bob.get(f"/api/v1/knowledge-bases/{kb_id}/graph").status_code == 404


def test_export_markdown_and_json(client, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "计算机网络", "网络课程")
    add_video(client, csrf, kb_id, workspace["dataset"]["tcp"]["video_id"])

    markdown = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/markdown")
    assert markdown.status_code == 200
    assert markdown.headers["content-type"].startswith("text/markdown")
    assert "attachment" in markdown.headers["content-disposition"]
    body = markdown.text
    assert "# 计算机网络" in body
    assert "TCP 拥塞控制" in body
    assert "拥塞窗口 cwnd" in body
    assert "#### 证据" in body

    exported = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/json")
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("application/json")
    payload = exported.json()
    assert payload["knowledge_base"]["name"] == "计算机网络"
    assert len(payload["videos"]) == 1
    assert payload["videos"][0]["video_key"].startswith("bilibili:")
    assert payload["cards"], "导出应包含可见卡片"
    card = payload["cards"][0]
    assert card["evidence"], "每张卡片应带证据"
    evidence = card["evidence"][0]
    assert evidence["segment_id"] == workspace["dataset"]["tcp"]["segment_ids"][0]
    assert evidence["video_title"] == "TCP 拥塞控制"
    assert evidence["start_seconds"] < evidence["end_seconds"]
    assert isinstance(payload["concepts"], list)
    assert "relations" in payload


def test_export_excludes_hidden_cards_and_foreign_kb(client, make_user, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "计算机网络")
    add_video(client, csrf, kb_id, workspace["dataset"]["tcp"]["video_id"])

    hidden_card_id = workspace["dataset"]["tcp"]["card_ids"][0]
    patch = client.patch(
        f"/api/v1/cards/{hidden_card_id}",
        json={"status": "hidden"},
        headers=web_headers(csrf),
    )
    assert patch.status_code == 200, patch.text

    payload = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/json").json()
    exported_ids = {card["id"] for card in payload["cards"]}
    assert hidden_card_id not in exported_ids
    assert len(exported_ids) == len(workspace["dataset"]["tcp"]["card_ids"]) - 1

    make_user("bob")
    bob = client.__class__(client.app)
    with bob:
        login(bob, "bob")
        assert (
            bob.get(f"/api/v1/knowledge-bases/{kb_id}/export/json").status_code == 404
        )
        assert (
            bob.get(f"/api/v1/knowledge-bases/{kb_id}/export/markdown").status_code
            == 404
        )


SECRET_PATTERNS = (
    "sk-",                 # 常见 API Key 前缀
    "DEEPSEEK_API_KEY",
    "knowflow_session",
    "knowflow_csrf",
    "Bearer ",
)


def test_export_contains_no_secrets_or_tokens(client, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "计算机网络")
    add_video(client, csrf, kb_id, workspace["dataset"]["tcp"]["video_id"])

    markdown = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/markdown").text
    exported_json = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/json").text

    for text, label in ((markdown, "markdown"), (exported_json, "json")):
        for pattern in SECRET_PATTERNS:
            assert pattern not in text, f"{label} 导出中出现了敏感标记：{pattern}"

    payload = json.loads(exported_json)
    assert "password" not in exported_json.lower()
    assert "token" not in json.dumps(payload).lower()


def test_export_markdown_names_subtitle_source(client, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "计算机网络")
    add_video(client, csrf, kb_id, workspace["dataset"]["tcp"]["video_id"])

    body = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/markdown").text
    assert "字幕来源：uploaded_srt" in body
    assert "lesson-1.srt" in body


def test_export_includes_guide_chapters_and_cross_kb_status(client, workspace) -> None:
    csrf = workspace["csrf"]
    kb_id = create_kb(client, csrf, "计算机网络")
    add_video(client, csrf, kb_id, workspace["dataset"]["tcp"]["video_id"])

    payload = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/json").json()
    video = payload["videos"][0]
    assert video["quick_summary"]["headline"], "导出应包含快速总结"
    assert video["quick_summary"]["key_terms"]
    assert "overview" in video["detailed_summary"]
    assert isinstance(video["detailed_summary"]["chapters"], list)
    assert video["analysis"]["id"]
    assert video["subtitle_source"]["type"] == "uploaded_srt"
    assert payload["cross_kb_links"] == [], "没有跨库候选时为空列表，而不是缺字段"

    markdown = client.get(f"/api/v1/knowledge-bases/{kb_id}/export/markdown").text
    assert "## 导学与章节" in markdown
    assert "**快速总结：**" in markdown


def test_export_lists_cross_kb_review_status(client, workspace, make_user) -> None:
    csrf = workspace["csrf"]
    kb_a = create_kb(client, csrf, "计算机网络")
    kb_b = create_kb(client, csrf, "操作系统")
    add_video(client, csrf, kb_a, workspace["dataset"]["tcp"]["video_id"])
    add_video(client, csrf, kb_b, workspace["dataset"]["os"]["video_id"])

    generated = client.post(
        "/api/v1/cross-kb/candidates",
        json={"kb_a_id": kb_a, "kb_b_id": kb_b},
        headers=web_headers(csrf),
    )
    assert generated.status_code == 201, generated.text
    link_id = generated.json()["data"]["items"][0]["id"]
    client.post(
        f"/api/v1/cross-kb/links/{link_id}/review",
        json={"status": "rejected", "review_note": "同词不同义"},
        headers=web_headers(csrf),
    )

    payload = client.get(f"/api/v1/knowledge-bases/{kb_a}/export/json").json()
    assert len(payload["cross_kb_links"]) == 1
    link = payload["cross_kb_links"][0]
    assert link["status"] == "rejected"
    assert link["review_note"] == "同词不同义"
    assert link["other_kb_name"] == "操作系统"
    assert link["reviewed_at"]

    markdown = client.get(f"/api/v1/knowledge-bases/{kb_a}/export/markdown").text
    assert "## 跨库候选审核记录" in markdown
    assert "状态：rejected" in markdown
