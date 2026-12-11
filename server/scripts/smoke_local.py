"""启动真实 API/Worker 的隔离冒烟；不操作浏览器、不调用真实模型。"""

from __future__ import annotations

import json
from contextlib import closing
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from hashlib import sha256

import httpx

ROOT = Path(__file__).resolve().parents[2]


def run() -> int:
    if not (ROOT / "apps/web/dist/index.html").is_file():
        raise SystemExit("请先在仓库根目录执行 pnpm build。")
    with tempfile.TemporaryDirectory(prefix="knowflow-smoke-") as temporary:
        directory = Path(temporary)
        with socket.socket() as port_socket:
            port_socket.bind(("127.0.0.1", 0))
            port = port_socket.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        extension_origin = "chrome-extension://smoke-local"
        environment = {**os.environ, "PYTHONPATH": str(ROOT / "server"),
            "DATA_DIR": str(directory), "DATABASE_URL": f"sqlite:///{(directory/'smoke.db').as_posix()}",
            "LLM_PROVIDER": "fake", "DEEPSEEK_API_KEY": "", "SESSION_COOKIE_SECURE": "false",
            "COOKIE_SECURE": "false", "WEB_ORIGINS": base, "EXTENSION_ORIGINS": extension_origin,
            "API_BASE_URL": base + "/api/v1", "WEB_DIST_DIR": str(ROOT / "apps/web/dist")}
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        common = {"cwd": ROOT, "env": environment, "creationflags": flags}
        for command in (["-m", "alembic", "-c", "server/alembic.ini", "upgrade", "head"],
            ["server/scripts/create_user.py", "--username", "smoke", "--password", "smoke-only-12345"]):
            result = subprocess.run([sys.executable, *command], **common, capture_output=True, text=True, timeout=30)
            if result.returncode:
                raise RuntimeError(f"启动准备失败：{result.stdout}\n{result.stderr}")

        processes = []
        log_path = directory / "process.log"
        with log_path.open("w+", encoding="utf-8") as log:
            try:
                processes.append(subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app",
                    "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
                    **common, stdout=log, stderr=log))
                processes.append(subprocess.Popen([sys.executable, "-m", "app.worker"],
                    **common, stdout=log, stderr=log))
                with httpx.Client(base_url=base, timeout=5, trust_env=False) as client:
                    deadline = time.monotonic() + 15
                    while True:
                        try:
                            if client.get("/api/v1/health").status_code == 200:
                                break
                        except httpx.TransportError:
                            pass
                        if time.monotonic() > deadline or processes[0].poll() is not None:
                            raise RuntimeError("API 未在时限内启动。")
                        time.sleep(.1)
                    check = lambda response, expected=200: checked(response, expected)
                    check(client.get("/api/v1/auth/me"), 401)
                    check(client.post("/api/v1/auth/login", headers={"Origin": base},
                        json={"username": "smoke", "password": "smoke-only-12345"}))
                    headers = {"Origin": base, "X-CSRF-Token": client.cookies["knowflow_csrf"]}
                    code = check(client.post("/api/v1/extension/pairing-codes", headers=headers), 201)["code"]
                    paired = check(client.post("/api/v1/extension/pair", headers={"Origin": extension_origin},
                        json={"code": code, "client_name": "isolated smoke"}), 201)
                    ext = {"Origin": extension_origin, "Authorization": "Bearer " + paired["token"],
                        "X-KnowFlow-Client": "extension/smoke"}
                    check(client.get("/api/v1/videos", headers=ext))
                    kb = check(client.post("/api/v1/knowledge-bases", headers=headers, json={"name": "冒烟测试"}), 201)["id"]
                    imported = check(client.post("/api/v1/videos/link-imports", headers=headers,
                        json={"text": "BV1GJ411x7h7", "kb_id": kb}))
                    video = imported["items"][0]["video_id"]
                    segments = [{"segment_index": i, "source_block_index": i, "start_seconds": i*10.,
                        "end_seconds": i*10.+10., "raw_text": f"窗口 cwnd 的字幕片段 {i}。",
                        "normalized_text": f"窗口 cwnd 的字幕片段 {i}。"} for i in range(6)]
                    uploaded = check(client.post(f"/api/v1/videos/{video}/transcripts", headers=ext, json={
                        "source_type": "uploaded_srt", "file_name": "self-authored-smoke.srt",
                        "track_hash": sha256(json.dumps(segments).encode()).hexdigest(), "segments": segments}), 201)
                    for key in ("first", "rebuild"):
                        job = check(client.post(f"/api/v1/videos/{video}/analyses", headers=ext,
                            json={"idempotency_key": key, "subtitle_track_id": uploaded["track"]["track_id"]}), 202)
                        deadline = time.monotonic() + 15
                        while True:
                            state = check(client.get(f"/api/v1/jobs/{job['job_id']}", headers=ext))
                            if state["status"] in ("succeeded", "failed"):
                                break
                            if time.monotonic() > deadline:
                                raise RuntimeError("Worker 未在时限内完成任务。")
                            time.sleep(.1)
                        assert state["status"] == "succeeded", state
                        learning = check(client.get(f"/api/v1/videos/{video}/learning"))
                        if key == "first":
                            saved_id = learning["cards"][0]["id"]
                            check(client.patch(f"/api/v1/cards/{saved_id}", headers=headers,
                                json={"starred": True, "user_note": "冒烟测试个人笔记"}))
                        else:
                            assert any(card["id"] == saved_id for card in learning["saved_cards"])
                    answer = check(client.post("/api/v1/qa", headers=headers,
                        json={"scope": {"type": "kb", "ids": [kb]}, "question": "cwnd 窗口是什么？"}))
                    assert answer["citations"] and not answer["refused"]
                    exported = client.get(f"/api/v1/knowledge-bases/{kb}/export/json")
                    assert exported.status_code == 200 and "冒烟测试个人笔记" in exported.text
                    assert client.get("/videos").status_code == 200
                    check(client.delete(f"/api/v1/extension/tokens/{paired['token_id']}", headers=headers), 204)
                    check(client.get("/api/v1/videos", headers=ext), 401)
                    with closing(sqlite3.connect(directory/"smoke.db")) as source, closing(sqlite3.connect(directory/"backup.db")) as target:
                        source.backup(target)
                        assert target.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
                    print(json.dumps({"result": "passed", "model": "fake", "real_processes": ["uvicorn", "worker"],
                        "checks": ["migrations", "login", "pair", "link import", "subtitle upload", "worker analysis",
                            "personal card rebuild", "qa citations", "export", "Web fallback", "revoke", "backup"]}, ensure_ascii=False))
            finally:
                for process in reversed(processes):
                    if process.poll() is None:
                        if sys.platform == "win32":
                            # Windows venv python 可能是转发器，必须结束本脚本启动的完整进程树。
                            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                                capture_output=True, creationflags=flags, timeout=10)
                        else:
                            process.terminate()
                        try:
                            process.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            process.wait(timeout=5)
                log.flush()
    return 0


def checked(response: httpx.Response, expected: int):
    if response.status_code != expected:
        raise AssertionError(f"{response.request.method} {response.request.url.path}: {response.status_code}: {response.text[:500]}")
    return response.json().get("data") if expected != 204 else None


if __name__ == "__main__":
    raise SystemExit(run())
