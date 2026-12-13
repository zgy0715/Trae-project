import json

from sqlalchemy import select

from app.models import AnalysisJob, KnowledgeBaseVideo, QaThread, SubtitleTrack, TranscriptSegment, Video
from conftest import login, web_headers

VIDEO = {
    "platform": "bilibili",
    "platform_video_id": "BV1GJ411x7h7",
    "part_key": "1",
    "part_number": 1,
    "title": "计算机网络 第 2 讲",
    "uploader_name": "示例 UP",
    "original_url": "https://www.bilibili.com/video/BV1GJ411x7h7/?p=1",
}

TRACK = {
    "source_type": "uploaded_srt",
    "track_hash": "a" * 64,
    "file_name": "demo.srt",
    "pipeline_version": "local-v1",
    "quality": {"status": "usable", "validSegmentCount": 2},
    "segments": [
        {
            "segment_index": 0,
            "source_block_index": 0,
            "start_seconds": 1.0,
            "end_seconds": 3.5,
            "raw_text": "第一段字幕",
            "normalized_text": "第一段字幕",
        },
        {
            "segment_index": 1,
            "source_block_index": 1,
            "start_seconds": 4.0,
            "end_seconds": 6.25,
            "raw_text": "第二段字幕",
            "normalized_text": "第二段字幕",
        },
    ],
}


def create_video(client, csrf, payload=None):
    response = client.post(
        "/api/v1/videos", json=payload or VIDEO, headers=web_headers(csrf)
    )
    assert response.status_code in (200, 201), response.text
    return response.json()["data"]["video"]["video_id"]


def add_track(client, csrf, video_id):
    response = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=TRACK,
        headers=web_headers(csrf),
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]


def list_videos(client, filter_name="all"):
    response = client.get("/api/v1/videos", params={"filter": filter_name})
    assert response.status_code == 200, response.text
    return response.json()["data"]


def test_archive_hides_from_default_list_and_restores(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    add_track(client, csrf, video_id)

    assert [item["id"] for item in list_videos(client)["items"]] == [video_id]

    archived = client.patch(
        f"/api/v1/videos/{video_id}",
        json={"archived": True},
        headers=web_headers(csrf),
    )
    assert archived.status_code == 200, archived.text
    assert archived.json()["data"]["archived_at"]

    default = list_videos(client)
    assert default["items"] == []
    assert default["counts"]["all"] == 0
    archived_list = list_videos(client, "archived")
    assert [item["id"] for item in archived_list["items"]] == [video_id]
    assert archived_list["counts"]["archived"] == 1

    detail = client.get(f"/api/v1/videos/{video_id}")
    assert detail.status_code == 200
    assert detail.json()["data"]["archived_at"]

    restored = client.patch(
        f"/api/v1/videos/{video_id}",
        json={"archived": False},
        headers=web_headers(csrf),
    )
    assert restored.status_code == 200
    assert restored.json()["data"]["archived_at"] is None
    assert [item["id"] for item in list_videos(client)["items"]] == [video_id]


def test_delete_removes_video_dependents_and_keeps_kb_threads(
    app, client, make_user
):
    user = make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    track = add_track(client, csrf, video_id)

    kb = client.post(
        "/api/v1/knowledge-bases",
        json={"name": "视频库删除测试"},
        headers=web_headers(csrf),
    )
    assert kb.status_code == 201, kb.text
    kb_id = kb.json()["data"]["id"]
    added = client.post(
        f"/api/v1/knowledge-bases/{kb_id}/videos",
        json={"video_id": video_id},
        headers=web_headers(csrf),
    )
    assert added.status_code in (200, 201), added.text

    with app.state.session_factory() as db:
        other_video = Video(
            owner_id=user.id,
            platform="bilibili",
            bvid="BV1xx411c7mD",
            part_key="1",
            part_number=1,
            video_key="bilibili:BV1xx411c7mD:1",
            title="另一个视频",
            original_url="https://www.bilibili.com/video/BV1xx411c7mD/",
        )
        db.add(other_video)
        db.flush()
        db.add_all(
            [
                QaThread(
                    owner_id=user.id,
                    scope_type="video",
                    scope_ids=json.dumps([video_id]),
                ),
                QaThread(
                    owner_id=user.id,
                    scope_type="video",
                    scope_ids=json.dumps([other_video.id]),
                ),
                QaThread(
                    owner_id=user.id,
                    scope_type="kb",
                    scope_ids=json.dumps([kb_id]),
                ),
            ]
        )
        db.commit()

    deleted = client.delete(
        f"/api/v1/videos/{video_id}", headers=web_headers(csrf)
    )
    assert deleted.status_code == 204, deleted.text
    assert client.get(f"/api/v1/videos/{video_id}").status_code == 404

    with app.state.session_factory() as db:
        assert db.get(Video, video_id) is None
        assert db.get(SubtitleTrack, track["track"]["track_id"]) is None
        assert db.scalar(
            select(TranscriptSegment).where(
                TranscriptSegment.track_id == track["track"]["track_id"]
            )
        ) is None
        assert db.scalar(
            select(KnowledgeBaseVideo).where(
                KnowledgeBaseVideo.video_id == video_id
            )
        ) is None
        threads = db.scalars(
            select(QaThread).where(QaThread.owner_id == user.id)
        ).all()
        assert len(threads) == 2
        assert all(json.loads(thread.scope_ids) != [video_id] for thread in threads)


def test_delete_is_rejected_while_analysis_is_active(app, client, make_user):
    user = make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    track = add_track(client, csrf, video_id)

    with app.state.session_factory() as db:
        db.add(
            AnalysisJob(
                owner_id=user.id,
                video_id=video_id,
                subtitle_track_id=track["track"]["track_id"],
                idempotency_key="busy-video-delete",
                status="queued",
            )
        )
        db.commit()

    response = client.delete(
        f"/api/v1/videos/{video_id}", headers=web_headers(csrf)
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "VIDEO_BUSY"
    assert client.get(f"/api/v1/videos/{video_id}").status_code == 200


def test_archive_and_delete_are_owner_scoped(client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    video_id = create_video(client, alice_csrf)

    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        assert bob_csrf
        patched = bob_client.patch(
            f"/api/v1/videos/{video_id}",
            json={"archived": True},
            headers=web_headers(bob_csrf),
        )
        assert patched.status_code == 404
        deleted = bob_client.delete(
            f"/api/v1/videos/{video_id}", headers=web_headers(bob_csrf)
        )
        assert deleted.status_code == 404

    assert client.get(f"/api/v1/videos/{video_id}").status_code == 200