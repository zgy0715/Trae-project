"""真实 Worker 进程的中断恢复回归。"""

from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import time

import pytest

from test_analysis import analysis_count, create_video, job_data, submit, upload_track


PAUSED_WORKER = """
import os
import time
from pathlib import Path
import app.worker as worker
from app.core.config import Settings

original_claim = worker.claim_job

def paused_claim(session_factory):
    job_id = original_claim(session_factory)
    if job_id:
        Path(os.environ["KNOWFLOW_TEST_CLAIM_MARKER"]).write_text(
            job_id, encoding="utf-8"
        )
        time.sleep(60)
    return job_id

worker.claim_job = paused_claim
worker.run_forever(Settings())
"""


def _stop_process(process: subprocess.Popen[str]) -> str:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=10)
    return process.communicate(timeout=5)[0] or ""


@pytest.mark.slow
def test_real_worker_process_recovers_after_forced_termination(
    tmp_path, client, make_user, app
) -> None:
    make_user("alice")
    from conftest import login

    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    _, _segment_ids = upload_track(client, csrf, video_id)
    created = submit(client, csrf, video_id, key="real-process-restart")
    assert created.status_code == 202, created.text
    job_id = created.json()["data"]["job_id"]

    settings = app.state.settings
    environment = os.environ.copy()
    environment.update(
        {
            "DATA_DIR": str(settings.data_dir),
            "DATABASE_URL": settings.resolved_database_url,
            "LLM_PROVIDER": "fake",
            "DEEPSEEK_API_KEY": "",
            "KNOWFLOW_TEST_CLAIM_MARKER": str(tmp_path / "claimed.txt"),
        }
    )
    server_dir = Path(__file__).resolve().parents[1]
    first = subprocess.Popen(
        [sys.executable, "-c", PAUSED_WORKER],
        cwd=server_dir,
        env=environment,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    second: subprocess.Popen[str] | None = None
    first_log = ""
    second_log = ""
    try:
        # 真实子进程要重新导入应用并连接 SQLite；Windows 高负载下 15 秒会误判，
        # 放宽到 60 秒，只验证“能抢占并恢复”，不把启动耗时当断言。
        deadline = time.monotonic() + 60
        marker = tmp_path / "claimed.txt"
        while not marker.exists() and time.monotonic() < deadline:
            if first.poll() is not None:
                break
            time.sleep(0.05)
        assert marker.exists(), f"Worker 未抢占任务：{_stop_process(first)}"
        assert marker.read_text(encoding="utf-8") == job_id

        first_log = _stop_process(first)
        assert job_data(client, job_id)["status"] == "processing"

        second = subprocess.Popen(
            [sys.executable, "-m", "app.worker"],
            cwd=server_dir,
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time.monotonic() + 60
        job = job_data(client, job_id)
        while job["status"] != "succeeded" and time.monotonic() < deadline:
            if second.poll() is not None:
                break
            time.sleep(0.1)
            job = job_data(client, job_id)
        assert job["status"] == "succeeded", (
            f"新 Worker 未恢复任务：{job}\nfirst:\n{first_log}\n"
            f"second:\n{_stop_process(second)}"
        )
        assert job["attempts"] == 2
        assert analysis_count(app, job_id) == 1
    finally:
        first_log = _stop_process(first) if first.poll() is None else first_log
        if second is not None:
            second_log = _stop_process(second)
    assert "Traceback" not in first_log
    assert "Traceback" not in second_log
