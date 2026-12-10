"""演示数据种子：三个知识库、三个视频、可选的真实分析。

用法（**在 server/ 目录下运行**，之后按脚本输出回仓库根目录启动服务）：::

    uv run python -m scripts.seed_demo --data-dir ../data/demo --analyze
    uv run python -m scripts.seed_demo --data-dir ../data/demo --reset --analyze  # 重建
    uv run python -m scripts.seed_demo --data-dir ../data/demo   # 只建数据，任务留给 Worker

脚本做的事：

1. 用 Alembic 迁移建库（不是 create_all），保证 Worker 启动自检看到 head 版本；
2. 建演示账号（默认 `demo`，口令取 `--password` 或 `DEMO_PASSWORD`）；
3. 建「计算机网络」「计网复习」「操作系统」三个知识库，三个视频各自上传自备演示字幕：
   同一个 BV 的第 1/2 P 是拥塞控制上下两讲，同属「计算机网络」（跨视频概念聚合）；
   第 2 P 同时收进「计网复习」，两个库共享同一视频与同一批概念（跨库候选）；
   第 3 P 是进程与线程，单独成库（第二个主题）；
4. `--analyze` 时用真实模型跑完整分析，再请求一次图谱与跨库候选。

字幕是仓库自备的演示文本，不是从 B 站抓取的原字幕（真实页面受 HTTP 412 限制，
历史 Spike 见 git）。脚本不写死任何卡片或回答。
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from hashlib import sha256
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = SERVER_DIR.parent
ALEMBIC_INI = SERVER_DIR / "alembic.ini"

sys.path.insert(0, str(SERVER_DIR / "tests"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.core.config import Settings  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.models import User  # noqa: E402
from app.main import create_app  # noqa: E402
from app.worker import run_pending  # noqa: E402
from kb_helpers import OS_SEGMENTS, TCP_SEGMENTS  # noqa: E402

WEB_ORIGIN = "http://127.0.0.1:5173"
DEMO_BV = "BV1GJ411x7h7"
DEFAULT_PASSWORD = "demo-pass-12345"

# 同一主题的第二讲：与第一讲共享 拥塞控制 / cwnd / ssthresh / AIMD / 资源分配。
TCP_PART_TWO = [
    "这一讲接着看拥塞控制的完整闭环，重点是把 cwnd 的变化放进真实链路里理解。",
    "发送方每次收到确认就扩大拥塞窗口，这就是拥塞避免里的加性增。",
    "出现丢包或超时后窗口按乘性减收缩，AIMD 的锯齿形状由此形成。",
    "ssthresh 决定慢启动何时结束，设得过低会让连接过早转入保守的线性增长。",
    "快速重传与快速恢复把一次丢包的开销降到最低，避免窗口重新回到一个报文段。",
    "拥塞控制本质上是一种资源分配机制：让有限的带宽资源被更多连接公平使用，避免整体吞吐塌陷。",
]

# 操作系统这一讲要能与 TCP 讲共享「资源分配」概念，便于演示跨库候选。
DEMO_OS_SEGMENTS = [
    "操作系统通过资源分配与调度，把有限的 CPU、内存和 I/O 资源分给多个进程。",
    *OS_SEGMENTS,
    "资源分配的单位是进程，调度的单位是线程，这决定了上下文切换的代价。",
]

# 同一讲可以被收进多个知识库：下集既在「计算机网络」，也在「计网复习」，
# 用来演示同一视频多库归属和跨库候选；跨库候选需要两库共享同一概念。
DEMO_KBS = ["计算机网络", "计网复习", "操作系统"]

DEMO_VIDEOS = [
    {
        "part_key": "1",
        "part_number": 1,
        "title": "TCP 拥塞控制（上）",
        "kbs": ["计算机网络"],
        "file_name": "tcp-congestion-1.srt",
        "segments": TCP_SEGMENTS,
    },
    {
        "part_key": "2",
        "part_number": 2,
        "title": "TCP 拥塞控制（下）",
        "kbs": ["计算机网络", "计网复习"],
        "file_name": "tcp-congestion-2.srt",
        "segments": TCP_PART_TWO,
    },
    {
        "part_key": "3",
        "part_number": 3,
        "title": "操作系统 进程与线程",
        "kbs": ["操作系统"],
        "file_name": "os-process-thread.srt",
        "segments": DEMO_OS_SEGMENTS,
    },
]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=REPO_DIR / "data" / "demo",
        help="演示数据目录（数据库与字幕都写在这里）",
    )
    parser.add_argument("--user", default="demo")
    parser.add_argument(
        "--password",
        default=os.environ.get("DEMO_PASSWORD", DEFAULT_PASSWORD),
        help="演示账号口令；默认取 DEMO_PASSWORD 或内置演示口令",
    )
    parser.add_argument(
        "--analyze",
        action="store_true",
        help="用真实模型跑分析并生成图谱与跨库候选（需要 DEEPSEEK_API_KEY）",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="先删掉 --data-dir 下的数据库与演示字幕，再重建（只用于演示库）",
    )
    return parser.parse_args()


def srt_stamp(seconds: float) -> str:
    total_ms = int(round(seconds * 1000))
    hours, rest = divmod(total_ms, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, millis = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def build_segments(texts: list[str]) -> list[dict]:
    segments = []
    for index, text in enumerate(texts):
        segments.append(
            {
                "segment_index": index,
                "source_block_index": index,
                "start_seconds": float(index * 10),
                "end_seconds": float(index * 10 + 9),
                "raw_text": text,
                "normalized_text": text,
            }
        )
    return segments


def write_srt(path: Path, segments: list[dict]) -> str:
    blocks = []
    for index, segment in enumerate(segments, start=1):
        blocks.append(
            f"{index}\n"
            f"{srt_stamp(segment['start_seconds'])} --> "
            f"{srt_stamp(segment['end_seconds'])}\n"
            f"{segment['normalized_text']}\n"
        )
    text = "\n".join(blocks)
    path.write_text(text, encoding="utf-8")
    return text


def migrate(database_url: str, data_dir: Path) -> None:
    """用独立进程跑 alembic，避免 env.py 的 Settings() 读到本进程的旧配置。"""
    env = os.environ.copy()
    env["DATA_DIR"] = str(data_dir)
    env["DATABASE_URL"] = database_url
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "head"],
        cwd=SERVER_DIR,
        env=env,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise SystemExit(f"alembic upgrade head 失败：\n{result.stdout}\n{result.stderr}")


def ensure_user(app, username: str, password: str) -> str:
    with app.state.session_factory() as db:
        existing = db.scalar(select(User).where(User.username == username))
        if existing is not None:
            raise SystemExit(
                f"账号 {username} 已存在。要重建演示库请加 --reset，"
                "或换一个 --data-dir；不要在已有库上重复灌种子。"
            )
        user = User(username=username, password_hash=hash_password(password))
        db.add(user)
        db.commit()
        return user.id


def login(client: TestClient, username: str, password: str) -> str:
    response = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
        headers={"Origin": WEB_ORIGIN},
    )
    if response.status_code != 200:
        raise SystemExit(f"登录失败：{response.status_code} {response.text}")
    csrf = client.cookies.get("knowflow_csrf")
    if not csrf:
        raise SystemExit("登录成功但没有拿到 CSRF Cookie。")
    return csrf


def web_headers(csrf: str) -> dict[str, str]:
    return {"Origin": WEB_ORIGIN, "X-CSRF-Token": csrf}


def main() -> int:
    args = parse_args()
    data_dir = args.data_dir.resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    subtitles_dir = data_dir / "subtitles"
    subtitles_dir.mkdir(parents=True, exist_ok=True)
    database = data_dir / "knowflow.db"
    database_url = f"sqlite:///{database.as_posix()}"

    if args.reset:
        # 只清 --data-dir 下的演示库；不能误删默认 data/knowflow.db 等真实数据。
        for name in ("knowflow.db", "knowflow.db-wal", "knowflow.db-shm"):
            (data_dir / name).unlink(missing_ok=True)
        for srt in subtitles_dir.glob("*.srt"):
            srt.unlink()
        print(f"已清空并重建演示库：{database}")

    migrate(database_url, data_dir)

    settings = Settings(
        data_dir=data_dir,
        database_url=database_url,
        llm_provider="deepseek",
    )
    app = create_app(settings)
    try:
        ensure_user(app, args.user, args.password)

        with TestClient(app) as client:
            csrf = login(client, args.user, args.password)
            headers = web_headers(csrf)

            kb_ids: dict[str, str] = {}
            for name in DEMO_KBS:
                response = client.post(
                    "/api/v1/knowledge-bases", json={"name": name}, headers=headers
                )
                if response.status_code != 201:
                    raise SystemExit(f"建知识库失败：{response.text}")
                kb_ids[name] = response.json()["data"]["id"]
                print(f"知识库「{name}」：{kb_ids[name]}")

            jobs: list[tuple[str, str]] = []
            seeded_videos: list[tuple[str, dict]] = []
            for spec in DEMO_VIDEOS:
                segments = build_segments(spec["segments"])
                srt_text = write_srt(subtitles_dir / spec["file_name"], segments)
                video_payload = {
                    "platform": "bilibili",
                    "platform_video_id": DEMO_BV,
                    "part_key": spec["part_key"],
                    "part_number": spec["part_number"],
                    "title": spec["title"],
                    "uploader_name": "演示 UP",
                    "original_url": (
                        f"https://www.bilibili.com/video/{DEMO_BV}"
                        f"/?p={spec['part_number']}"
                    ),
                }
                response = client.post("/api/v1/videos", json=video_payload, headers=headers)
                if response.status_code != 201:
                    raise SystemExit(f"建视频失败：{response.text}")
                video_id = response.json()["data"]["video"]["video_id"]
                seeded_videos.append((video_id, spec))

                response = client.post(
                    f"/api/v1/videos/{video_id}/transcripts",
                    json={
                        "source_type": "uploaded_srt",
                        "track_hash": sha256(srt_text.encode("utf-8")).hexdigest(),
                        "file_name": spec["file_name"],
                        "pipeline_version": "demo-v1",
                        "quality": {"status": "usable", "source": "self-authored-demo"},
                        "segments": segments,
                    },
                    headers=headers,
                )
                if response.status_code not in (200, 201):
                    raise SystemExit(f"上传字幕失败：{response.text}")

                for kb_name in spec["kbs"]:
                    response = client.post(
                        f"/api/v1/knowledge-bases/{kb_ids[kb_name]}/videos",
                        json={"video_id": video_id},
                        headers=headers,
                    )
                    if response.status_code not in (200, 201):
                        raise SystemExit(f"加入知识库失败：{response.text}")

                created = client.post(
                    f"/api/v1/videos/{video_id}/analyses",
                    json={"idempotency_key": f"seed:{spec['part_key']}"},
                    headers=headers,
                )
                if created.status_code != 202:
                    raise SystemExit(f"提交分析失败：{created.text}")
                job_id = created.json()["data"]["job_id"]
                jobs.append((job_id, spec["title"]))
                print(
                    f"视频「{spec['title']}」：{video_id}，"
                    f"{len(segments)} 段字幕，任务 {job_id}"
                )

            if args.analyze:
                if not settings.llm_configured:
                    raise SystemExit("未配置 DEEPSEEK_API_KEY，无法执行 --analyze。")
                while True:
                    job_id = run_pending(app.state.session_factory, settings)
                    if job_id is None:
                        break
                for job_id, title in jobs:
                    data = client.get(f"/api/v1/jobs/{job_id}").json()["data"]
                    error = data.get("error") or {}
                    print(
                        f"分析「{title}」：{data['status']}"
                        f"{'，' + error.get('code', '') + ' ' + error.get('message', '') if error else ''}"
                    )
            else:
                print("任务已排队：启动 Worker 后会依次分析。")

            for name, kb_id in kb_ids.items():
                graph = client.get(
                    f"/api/v1/knowledge-bases/{kb_id}/graph"
                ).json()["data"]
                print(
                    f"图谱「{name}」：{len(graph['nodes'])} 节点 / "
                    f"{len(graph['edges'])} 条边"
                )

            if args.analyze:
                # 首页「继续看」演示：给前两个视频写入进度，位置落在第 2 章开头附近。
                for video_id, spec in seeded_videos[:2]:
                    learning = client.get(
                        f"/api/v1/videos/{video_id}/learning"
                    ).json()["data"]
                    chapters = learning["detailed_summary"]["chapters"]
                    if not chapters:
                        continue
                    chapter = chapters[min(1, len(chapters) - 1)]
                    span = max(
                        chapter["end_seconds"] - chapter["start_seconds"], 30.0
                    )
                    position = round(chapter["start_seconds"] + span * 0.2, 1)
                    duration = round(
                        max(item["end_seconds"] for item in chapters), 1
                    )
                    saved = client.put(
                        f"/api/v1/videos/{video_id}/progress",
                        json={
                            "position_seconds": position,
                            "duration_seconds": duration,
                            "source": "web",
                        },
                        headers=headers,
                    )
                    if saved.status_code != 200:
                        print(f"写入进度失败：{saved.status_code} {saved.text}")
                    else:
                        print(
                            f"继续看「{spec['title']}」：{position:.0f}s · "
                            f"{chapter['title']}"
                        )

            if args.analyze:
                response = client.post(
                    "/api/v1/cross-kb/candidates",
                    json={
                        "kb_a_id": kb_ids["计算机网络"],
                        "kb_b_id": kb_ids["计网复习"],
                    },
                    headers=headers,
                )
                if response.status_code == 201:
                    links = response.json()["data"]["items"]
                    print(f"跨库候选：{len(links)} 条")
                    for link in links[:5]:
                        print(
                            f"  - {link['left']['concept_name']} ↔ "
                            f"{link['right']['concept_name']}"
                        )
                else:
                    print(f"跨库候选请求失败：{response.status_code} {response.text}")
    finally:
        app.state.engine.dispose()

    print()
    print("下一步（回到仓库根目录执行，PowerShell）：")
    print(f'  $env:DATA_DIR="{data_dir}"')
    print(f'  $env:DATABASE_URL="{database_url}"')
    print(
        "  uv run --project server uvicorn app.main:app --app-dir server "
        "--host 127.0.0.1 --port 8000"
    )
    print("  uv run --project server python -m app.worker")
    print("Web（另开终端，同样在仓库根目录）：pnpm --filter @knowflow/web dev")
    print(f"  登录：{args.user} / {args.password}")
    print(f"  字幕与数据库：{data_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())