from conftest import (
    EXTENSION_ORIGIN,
    extension_headers,
    login,
    pair_extension,
    web_headers,
)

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


def create_video(client, csrf):
    response = client.post("/api/v1/videos", json=VIDEO, headers=web_headers(csrf))
    assert response.status_code == 201, response.text
    return response.json()["data"]["video"]["video_id"]


def test_video_upsert_is_idempotent(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")

    first = client.post("/api/v1/videos", json=VIDEO, headers=web_headers(csrf))
    second = client.post("/api/v1/videos", json=VIDEO, headers=web_headers(csrf))

    assert first.status_code == 201
    assert second.status_code == 200
    assert first.json()["data"]["video"]["video_id"] == second.json()["data"]["video"]["video_id"]
    assert second.json()["data"]["is_new"] is False
    assert second.json()["data"]["video"]["video_key"] == "bilibili:BV1GJ411x7h7:1"


def test_video_owner_isolation(client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    video_id = create_video(client, alice_csrf)

    bob_client = client.__class__(client.app)
    with bob_client:
        bob_csrf = login(bob_client, "bob")
        assert bob_csrf
        assert bob_client.get(f"/api/v1/videos/{video_id}").status_code == 404


def test_transcript_upload_is_idempotent_and_uuid_based(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)

    first = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=TRACK,
        headers=web_headers(csrf),
    )
    second = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=TRACK,
        headers=web_headers(csrf),
    )

    assert first.status_code == 201, first.text
    assert second.status_code == 200, second.text
    first_data = first.json()["data"]
    second_data = second.json()["data"]
    assert first_data["is_new"] is True
    assert second_data["is_new"] is False
    assert first_data["track"]["track_id"] == second_data["track"]["track_id"]
    assert first_data["track"]["track_hash"] == TRACK["track_hash"]
    assert len(first_data["segments"]) == 2
    assert all(segment["segment_id"] for segment in first_data["segments"])
    assert first_data["segments"][0]["segment_id"] != f"local:{TRACK['track_hash']}:0"

    segments = client.get(f"/api/v1/transcripts/{first_data['track']['track_id']}/segments")
    assert segments.status_code == 200
    assert segments.json()["meta"]["total"] == 2
    assert segments.json()["data"][1]["start_seconds"] == 4.0


def test_page_visible_track_is_accepted(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)

    payload = {
        **TRACK,
        "source_type": "page_visible",
        "track_hash": "c" * 64,
        "file_name": "bilibili-ai-zh.json",
        "quality": {"status": "usable", "source": "page_visible"},
    }
    response = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=payload,
        headers=web_headers(csrf),
    )
    assert response.status_code == 201, response.text
    data = response.json()["data"]
    assert data["track"]["source_type"] == "page_visible"
    assert data["track"]["segment_count"] == 2
    assert data["is_new"] is True


def test_invalid_segment_batch_is_rejected_without_writes(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)

    invalid = {
        **TRACK,
        "track_hash": "b" * 64,
        "segments": [
            {
                **TRACK["segments"][0],
                "end_seconds": 0.5,
            }
        ],
    }
    response = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=invalid,
        headers=web_headers(csrf),
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "SUBTITLE_INVALID"

    tracks = client.get(f"/api/v1/videos/{video_id}/transcripts")
    assert tracks.status_code == 200
    assert tracks.json()["data"] == []


def test_invalid_segment_indices_are_rejected(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    invalid = {
        **TRACK,
        "track_hash": "c" * 64,
        "segments": [
            {**TRACK["segments"][0], "segment_index": 1},
            {**TRACK["segments"][1], "segment_index": 3},
        ],
    }
    response = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=invalid,
        headers=web_headers(csrf),
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "SUBTITLE_INVALID"


def test_transcript_requires_csrf_for_cookie_auth(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    response = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=TRACK,
        headers={"Origin": "http://127.0.0.1:5173"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "CSRF_INVALID"


def test_extension_token_can_upload_without_csrf(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    token = pair_extension(client, csrf)
    headers = extension_headers(token)

    video = client.post("/api/v1/videos", json=VIDEO, headers=headers)
    assert video.status_code == 201, video.text
    video_id = video.json()["data"]["video"]["video_id"]

    track = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=TRACK,
        headers=headers,
    )
    assert track.status_code == 201, track.text
    assert track.json()["data"]["track"]["segment_count"] == 2


def test_transcript_cross_owner_is_hidden(client, make_user):
    make_user("alice")
    make_user("bob")
    alice_csrf = login(client, "alice")
    video_id = create_video(client, alice_csrf)
    track = client.post(
        f"/api/v1/videos/{video_id}/transcripts",
        json=TRACK,
        headers=web_headers(alice_csrf),
    )
    track_id = track.json()["data"]["track"]["track_id"]

    bob_client = client.__class__(client.app)
    with bob_client:
        login(bob_client, "bob")
        assert bob_client.get(f"/api/v1/videos/{video_id}").status_code == 404
        assert bob_client.get(f"/api/v1/transcripts/{track_id}/segments").status_code == 404
