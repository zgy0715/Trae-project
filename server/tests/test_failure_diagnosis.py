"""失败原因可诊断：模型 HTTP 状态拆分、库结构落后映射、Worker 启动自检。"""

from __future__ import annotations

import logging
from pathlib import Path

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import select, text

from app.core.config import Settings
from app.db import Base, create_db_engine
from app.models import LlmCall
from app.services.analysis_service import (
    PROMPTS,
    RETRYABLE_ERROR_CODES,
    schema_outdated_detail,
)
from app.services.llm import DeepSeekClient, LlmError
from app.worker import check_schema, head_revision, run_forever

from conftest import login
from test_analysis import (
    analysis_count,
    create_video,
    job_data,
    run_next,
    submit,
    upload_track,
)

SERVER_DIR = Path(__file__).resolve().parents[1]


@pytest.fixture
def workspace(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    video_id = create_video(client, csrf)
    track_id, segment_ids = upload_track(client, csrf, video_id)
    return {
        "client": client,
        "csrf": csrf,
        "video_id": video_id,
        "track_id": track_id,
        "segment_ids": segment_ids,
    }


def llm_settings() -> Settings:
    return Settings(
        llm_provider="deepseek",
        deepseek_api_key="sk-test",
        llm_max_retries=1,
        llm_timeout_seconds=5,
    )


def build_client(
    responses: list[httpx.Response],
) -> tuple[DeepSeekClient, list[httpx.Request]]:
    """MockTransport 记录每次真实发出的请求，最后一个响应重复使用。"""
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return responses[min(len(seen) - 1, len(responses) - 1)]

    client = DeepSeekClient(llm_settings(), transport=httpx.MockTransport(handler))
    return client, seen


def chat(client: DeepSeekClient) -> None:
    client.chat_json(
        system="system", user="user", purpose="quick", max_tokens=10, temperature=0.0
    )


def test_402_reports_balance_shortage_without_retry() -> None:
    client, requests = build_client(
        [httpx.Response(402, json={"error": {"message": "Insufficient Balance"}})]
    )
    with pytest.raises(LlmError) as caught:
        chat(client)
    assert caught.value.code == "LLM_INSUFFICIENT_BALANCE"
    assert "余额不足" in caught.value.detail
    assert "Insufficient Balance" in caught.value.detail
    assert len(requests) == 1  # 余额不足重试也不会成功
    assert "LLM_INSUFFICIENT_BALANCE" not in RETRYABLE_ERROR_CODES


def test_401_reports_auth_failure() -> None:
    client, requests = build_client([httpx.Response(401, json={})])
    with pytest.raises(LlmError) as caught:
        chat(client)
    assert caught.value.code == "LLM_AUTH_FAILED"
    assert "密钥" in caught.value.detail
    assert len(requests) == 1


def test_429_is_rate_limited_and_retried() -> None:
    client, requests = build_client([httpx.Response(429, json={})])
    with pytest.raises(LlmError) as caught:
        chat(client)
    assert caught.value.code == "LLM_RATE_LIMITED"
    assert len(requests) == 2  # llm_max_retries=1
    assert "LLM_RATE_LIMITED" in RETRYABLE_ERROR_CODES


def test_5xx_is_unavailable_and_retried() -> None:
    client, requests = build_client([httpx.Response(503, json={})])
    with pytest.raises(LlmError) as caught:
        chat(client)
    assert caught.value.code == "LLM_UNAVAILABLE"
    assert len(requests) == 2
    assert "LLM_UNAVAILABLE" in RETRYABLE_ERROR_CODES


def test_other_4xx_is_request_rejected() -> None:
    client, requests = build_client(
        [httpx.Response(400, json={"error": {"message": "invalid model"}})]
    )
    with pytest.raises(LlmError) as caught:
        chat(client)
    assert caught.value.code == "LLM_REQUEST_REJECTED"
    assert "invalid model" in caught.value.detail
    assert len(requests) == 1


def test_balance_error_does_not_burn_attempts(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"], key="balance")
    job_id = created.json()["data"]["job_id"]

    _, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        errors={"quick": ["LLM_INSUFFICIENT_BALANCE"]},
    )
    assert ok is False
    job = job_data(client, job_id)
    assert job["status"] == "failed"
    assert job["attempts"] == 1
    assert job["error"]["code"] == "LLM_INSUFFICIENT_BALANCE"


def test_missing_column_marks_job_db_schema_outdated(workspace, app) -> None:
    client = workspace["client"]
    created = submit(client, workspace["csrf"], workspace["video_id"], key="schema")
    job_id = created.json()["data"]["job_id"]

    with app.state.engine.begin() as connection:
        connection.execute(
            text("ALTER TABLE transcript_segments DROP COLUMN normalized_text")
        )

    _, ok = run_next(app, segment_ids=workspace["segment_ids"])
    assert ok is False
    job = job_data(client, job_id)
    assert job["status"] == "failed"
    assert job["error"]["code"] == "DB_SCHEMA_OUTDATED"
    assert "缺少列" in job["error"]["message"]
    assert "alembic upgrade head" in job["error"]["message"]
    assert analysis_count(app, job_id) == 0


class _FailingQaClient:
    """问答模型通道失败：run_qa 应透传错误码与可执行文案。"""

    def answer(self, *, question, pack, topics, history=()):  # type: ignore[no-untyped-def]
        raise LlmError("LLM_AUTH_FAILED", "模型密钥无效")


def test_qa_passes_model_error_code_through(qa_workspace) -> None:
    from app.core.errors import ApiError
    from app.services.qa import run_qa

    with qa_workspace["app"].state.session_factory() as db:
        with pytest.raises(ApiError) as caught:
            run_qa(
                db,
                qa_workspace["app"].state.settings,
                owner_id=qa_workspace["user"].id,
                scope_type="kb",
                scope_ids=[qa_workspace["kb_id"]],
                question="什么是拥塞窗口 cwnd？",
                client=_FailingQaClient(),
            )
    assert caught.value.code == "LLM_AUTH_FAILED"
    assert caught.value.message == "模型密钥无效或没有权限，请到「设置 → 模型」检查。"


def test_schema_outdated_detail_ignores_unrelated_db_errors() -> None:
    assert schema_outdated_detail(RuntimeError("database is locked")) is None
    assert schema_outdated_detail(RuntimeError("no such column: t.c")) == "缺少列 t.c"


def migrate(path: Path, monkeypatch: pytest.MonkeyPatch, revision: str) -> Config:
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{path.as_posix()}")
    config = Config(str(SERVER_DIR / "alembic.ini"))
    command.upgrade(config, revision)
    return config


def test_finish_reason_length_is_explicit_and_not_retried(workspace, app) -> None:
    job_id = submit(workspace["client"], workspace["csrf"], workspace["video_id"])
    job_id = job_id.json()["data"]["job_id"]

    claimed, ok = run_next(
        app,
        segment_ids=workspace["segment_ids"],
        finish_reasons={"detailed": ["length"]},
    )
    assert claimed == job_id
    assert ok is False

    data = job_data(workspace["client"], job_id)
    assert data["status"] == "failed"
    assert data["error"]["code"] == "LLM_OUTPUT_TRUNCATED"
    assert "max_tokens=6000" in data["error"]["message"]

    # 视频列表也要带出失败原因，任务页不用回面板才能看到。
    videos = workspace["client"].get("/api/v1/videos").json()["data"]["items"]
    item = next(row for row in videos if row["id"] == workspace["video_id"])
    assert item["last_error"]["code"] == "LLM_OUTPUT_TRUNCATED"

    with app.state.session_factory() as db:
        calls = list(
            db.scalars(select(LlmCall).where(LlmCall.job_id == job_id)).all()
        )
    # 截断后不再发一次同样预算的 repair 请求。
    assert [call.purpose for call in calls] == ["quick", "detailed"]
    assert calls[-1].completion_tokens is not None


def test_prompt_budgets_cover_long_videos() -> None:
    # 471 段 / 20 分钟的课程曾因 2000 上限被截断；这里守住输出预算不回退。
    assert PROMPTS["detailed"]["max_tokens"] >= 4000
    assert PROMPTS["cards"]["max_tokens"] >= 4000


def test_deepseek_client_returns_finish_reason() -> None:
    response = httpx.Response(
        200,
        json={
            "choices": [
                {"message": {"content": "{}"}, "finish_reason": "length"}
            ],
            "usage": {"prompt_tokens": 10, "completion_tokens": 6000},
        },
    )
    client, _ = build_client([response])
    result = client.chat_json(
        system="system", user="user", purpose="quick", max_tokens=6000, temperature=0.0
    )
    assert result.finish_reason == "length"
    assert result.completion_tokens == 6000


def test_worker_refuses_when_database_is_behind_head(
    tmp_path, monkeypatch, caplog
) -> None:
    database = tmp_path / "behind.db"
    config = migrate(database, monkeypatch, "head")
    command.stamp(config, "0005_cross_kb")

    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{database.as_posix()}",
        llm_provider="fake",
        deepseek_api_key="",
    )
    engine = create_db_engine(settings.resolved_database_url)
    status = check_schema(engine)
    engine.dispose()

    assert status.state == "outdated"
    assert status.current == "0005_cross_kb"
    assert status.head == head_revision()

    # alembic 的 fileConfig 会禁用已有 logger 并清空 root handlers；
    # 重新启用 logger、挂回 caplog 的 handler 再断言日志。
    logging.getLogger("knowflow.worker").disabled = False
    root_logger = logging.getLogger()
    if caplog.handler not in root_logger.handlers:
        root_logger.addHandler(caplog.handler)

    # 落后时 Worker 在领取任务前退出，终端给出可读提示而不是崩溃。
    with caplog.at_level(logging.ERROR, logger="knowflow.worker"):
        with pytest.raises(SystemExit) as exit_info:
            run_forever(settings)
    assert exit_info.value.code == 2
    assert "0005_cross_kb" in caplog.text
    assert "alembic upgrade head" in caplog.text
    assert "Traceback" not in caplog.text


def test_schema_check_ok_at_head_and_unversioned_without_alembic(
    tmp_path, monkeypatch
) -> None:
    database = tmp_path / "head.db"
    migrate(database, monkeypatch, "head")
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{database.as_posix()}",
        llm_provider="fake",
        deepseek_api_key="",
    )
    engine = create_db_engine(settings.resolved_database_url)
    status = check_schema(engine)
    engine.dispose()
    assert status.state == "ok"
    assert status.current == head_revision()

    # 测试/手工建库没有 alembic_version：只告警，不阻止领取任务。
    bare = tmp_path / "bare.db"
    bare_engine = create_db_engine(f"sqlite:///{bare.as_posix()}")
    Base.metadata.create_all(bare_engine)
    bare_status = check_schema(bare_engine)
    bare_engine.dispose()
    assert bare_status.state == "unversioned"
    assert "alembic upgrade head" in bare_status.message()

    # 完全没初始化的库：连业务表都没有，拒绝启动。
    empty = tmp_path / "empty.db"
    empty_engine = create_db_engine(f"sqlite:///{empty.as_posix()}")
    empty_status = check_schema(empty_engine)
    empty_engine.dispose()
    assert empty_status.state == "empty"
    assert "alembic upgrade head" in empty_status.message()
