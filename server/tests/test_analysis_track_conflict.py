"""新字幕不能被静默替换成另一个仍在处理的字幕任务。"""

from conftest import login
from test_analysis import create_video, submit, upload_track


def test_active_job_cannot_substitute_a_different_track(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video = create_video(client, csrf)
    old, _ = upload_track(client, csrf, video, "a")
    created = submit(client, csrf, video, key="old", track_id=old)
    assert created.status_code == 202
    new, _ = upload_track(client, csrf, video, "b")
    conflict = submit(client, csrf, video, key="new", track_id=new)
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "ANALYSIS_IN_PROGRESS"
    same = submit(client, csrf, video, key="same-track", track_id=old)
    assert same.status_code == 200
    assert same.json()["data"]["job_id"] == created.json()["data"]["job_id"]
