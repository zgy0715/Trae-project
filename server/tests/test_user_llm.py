"""按账号模型配置：加密、隔离、校验与 OpenAI 兼容通道。"""

from __future__ import annotations

import json

import httpx
import pytest

from app.core.config import Settings
from app.models import UserLlmConfig
from app.services.llm import (
    LlmConfig,
    LlmError,
    OpenAICompatibleClient,
    build_llm_client,
)
from app.services.qa_model import build_qa_client
from app.services.user_llm import (
    decrypt_api_key,
    encrypt_api_key,
    probe_llm_config,
    resolve_llm_config,
    save_user_llm_config,
)

from conftest import login, web_headers


def _payload(**overrides) -> dict:
    data = {
        "provider": "deepseek",
        "base_url": "https://api.deepseek.com/v1",
        "model": "deepseek-chat",
        "json_mode": True,
        "api_key": "sk-personal-secret-5678",
    }
    data.update(overrides)
    return data


def test_settings_api_encrypts_key_and_never_returns_it(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")

    initial = client.get("/api/v1/settings/llm")
    assert initial.status_code == 200
    data = initial.json()["data"]
    assert data["source"] == "server"
    assert data["personal"] is None
    assert any(item["key"] == "ollama" for item in data["presets"])

    saved = client.put(
        "/api/v1/settings/llm", json=_payload(), headers=web_headers(csrf)
    )
    assert saved.status_code == 200, saved.text
    text = saved.text
    assert "sk-personal-secret-5678" not in text
    personal = saved.json()["data"]["personal"]
    assert personal["key_set"] is True
    assert personal["key_hint"].endswith("5678")

    with client.app.state.session_factory() as db:
        row = db.get(UserLlmConfig, _owner_id(client))
        assert row is not None
        assert row.api_key_encrypted
        assert "sk-personal-secret-5678" not in row.api_key_encrypted
        assert row.api_key_hint == "…5678"

    cleared = client.delete("/api/v1/settings/llm", headers=web_headers(csrf))
    assert cleared.status_code == 200
    assert cleared.json()["data"]["source"] == "server"


def _owner_id(client) -> str:
    return client.get("/api/v1/auth/me").json()["data"]["user"]["id"]


def test_requires_key_for_presets_but_not_ollama(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")

    missing = client.put(
        "/api/v1/settings/llm",
        json=_payload(provider="deepseek", api_key=None),
        headers=web_headers(csrf),
    )
    assert missing.status_code == 422
    assert missing.json()["error"]["code"] == "LLM_KEY_REQUIRED"

    ollama = client.put(
        "/api/v1/settings/llm",
        json={
            "provider": "ollama",
            "base_url": "http://127.0.0.1:11434/v1",
            "model": "qwen2.5:7b",
            "json_mode": False,
            "api_key": None,
        },
        headers=web_headers(csrf),
    )
    assert ollama.status_code == 200, ollama.text
    assert ollama.json()["data"]["personal"]["provider"] == "ollama"
    assert ollama.json()["data"]["personal"]["key_set"] is False


def test_configs_are_isolated_by_owner(client, make_user):
    make_user("alice")
    make_user("bob")
    csrf_a = login(client, "alice")
    assert client.put(
        "/api/v1/settings/llm", json=_payload(), headers=web_headers(csrf_a)
    ).status_code == 200

    csrf_b = login(client, "bob")
    bob = client.get("/api/v1/settings/llm")
    assert bob.status_code == 200
    assert bob.json()["data"]["source"] == "server"

    assert client.put(
        "/api/v1/settings/llm",
        json=_payload(provider="openai", model="gpt-4o-mini"),
        headers=web_headers(csrf_b),
    ).status_code == 200

    csrf_a2 = login(client, "alice")
    alice = client.get("/api/v1/settings/llm")
    assert alice.status_code == 200
    assert alice.json()["data"]["personal"]["provider"] == "deepseek"

    with client.app.state.session_factory() as db:
        alice_row = db.get(UserLlmConfig, _owner_id(client))
        assert alice_row.provider == "deepseek"

    # 登录 Bob 后确认他的配置没有被 Alice 覆盖。
    login(client, "bob")
    bob_again = client.get("/api/v1/settings/llm")
    assert bob_again.json()["data"]["personal"]["provider"] == "openai"


@pytest.mark.parametrize(
    "base_url",
    [
        "file:///etc/passwd",
        "http://169.254.169.254/v1",
        "https://user:pass@example.com/v1",
        "not-a-url",
    ],
)
def test_rejects_unsafe_or_invalid_base_urls(client, make_user, base_url):
    make_user("alice")
    csrf = login(client, "alice")
    response = client.put(
        "/api/v1/settings/llm",
        json=_payload(base_url=base_url),
        headers=web_headers(csrf),
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"].startswith("LLM_BASE_URL")


@pytest.mark.parametrize(
    "base_url",
    [
        "http://127.0.0.1:8000/v1",
        "http://localhost:11434/v1",
        "http://10.0.0.5/v1",
        "http://169.254.169.254./v1",
        "http://[::1]:8000/v1",
    ],
)
def test_custom_provider_rejects_private_targets(client, make_user, base_url):
    make_user("alice")
    csrf = login(client, "alice")
    response = client.put(
        "/api/v1/settings/llm",
        json=_payload(provider="custom", base_url=base_url, model="my-model"),
        headers=web_headers(csrf),
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "LLM_BASE_URL_INVALID"


def test_ollama_can_use_loopback(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    response = client.put(
        "/api/v1/settings/llm",
        json=_payload(
            provider="ollama",
            base_url="http://127.0.0.1:11434/v1",
            model="qwen2.5:7b",
            api_key="",
        ),
        headers=web_headers(csrf),
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"]["personal"]["provider"] == "ollama"


def test_key_encryption_round_trip_and_file(app):
    settings = Settings(data_dir=app.state.settings.data_dir, llm_provider="fake")
    token = encrypt_api_key(settings, "sk-round-trip-1234")
    assert "sk-round-trip-1234" not in token
    assert decrypt_api_key(settings, token) == "sk-round-trip-1234"
    assert (settings.data_dir / ".model_key").is_file()


def test_key_can_come_from_env_secret(app):
    settings = Settings(
        data_dir=app.state.settings.data_dir,
        llm_provider="fake",
        model_key_secret="test-secret",
    )
    token = encrypt_api_key(settings, "sk-env-secret")
    assert decrypt_api_key(settings, token) == "sk-env-secret"
    assert not (settings.data_dir / ".model_key").exists()


def test_resolve_falls_back_to_server_and_uses_personal(client, make_user):
    make_user("alice")
    login(client, "alice")
    owner_id = _owner_id(client)
    settings = Settings(
        data_dir=client.app.state.settings.data_dir,
        llm_provider="deepseek",
        deepseek_api_key="sk-server-default",
        llm_model="deepseek-chat",
    )
    with client.app.state.session_factory() as db:
        fallback = resolve_llm_config(db, settings, owner_id)
        assert fallback.source == "server"
        save_user_llm_config(
            db,
            settings,
            owner_id,
            provider="custom",
            base_url="https://llm.example.test/v1",
            model="my-model",
            api_key="sk-custom",
            json_mode=False,
        )
        personal = resolve_llm_config(db, settings, owner_id)
        assert personal.source == "personal"
        assert personal.model == "my-model"
        assert personal.api_key == "sk-custom"
        assert personal.json_mode is False


def test_openai_compatible_client_uses_config(app):
    settings = Settings(data_dir=app.state.settings.data_dir, llm_provider="deepseek")
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"content": '{"ok": true}'}, "finish_reason": "stop"}
                ],
                "usage": {"prompt_tokens": 3, "completion_tokens": 4},
            },
        )

    config = LlmConfig(
        provider="custom",
        base_url="https://llm.example.test/v1",
        model="my-model",
        api_key="sk-custom",
        json_mode=True,
        source="personal",
    )
    channel = OpenAICompatibleClient(
        settings, config=config, transport=httpx.MockTransport(handler)
    )
    result = channel.chat_json(
        system="system", user="user", purpose="quick", max_tokens=10, temperature=0.0
    )
    assert result.content == '{"ok": true}'
    assert result.finish_reason == "stop"
    request = seen[0]
    assert str(request.url) == "https://llm.example.test/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer sk-custom"
    body = json.loads(request.content)
    assert body["model"] == "my-model"
    assert body["response_format"] == {"type": "json_object"}

    config_no_json = LlmConfig(
        provider="ollama",
        base_url="http://127.0.0.1:11434/v1",
        model="qwen2.5:7b",
        api_key=None,
        json_mode=False,
        source="personal",
    )
    channel_no_json = OpenAICompatibleClient(
        settings, config=config_no_json, transport=httpx.MockTransport(handler)
    )
    channel_no_json.chat_json(
        system="system", user="user", purpose="quick", max_tokens=10, temperature=0.0
    )
    assert "response_format" not in json.loads(seen[1].content)
    assert "authorization" not in seen[1].headers


def test_probe_reports_model_and_latency(app):
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200, json={"choices": [{"message": {"content": "OK"}}]}
        )

    result = probe_llm_config(
        LlmConfig(
            provider="custom",
            base_url="https://llm.example.test/v1",
            model="my-model",
            api_key="sk-custom",
            json_mode=True,
        ),
        transport=httpx.MockTransport(handler),
    )
    assert result.reply == "OK"
    assert result.model == "my-model"
    assert seen[0].headers["authorization"] == "Bearer sk-custom"


def test_probe_maps_http_errors(app):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(402, json={"error": {"message": "余额不足"}})

    with pytest.raises(LlmError) as caught:
        probe_llm_config(
            LlmConfig(
                provider="custom",
                base_url="https://llm.example.test/v1",
                model="my-model",
                api_key="sk-custom",
                json_mode=True,
            ),
            transport=httpx.MockTransport(handler),
        )
    assert caught.value.code == "LLM_INSUFFICIENT_BALANCE"


def test_build_clients_use_personal_model(app):
    settings = Settings(
        data_dir=app.state.settings.data_dir,
        llm_provider="deepseek",
        deepseek_api_key="",
    )
    config = LlmConfig(
        provider="custom",
        base_url="https://llm.example.test/v1",
        model="my-model",
        api_key="sk-custom",
        json_mode=True,
        source="personal",
    )
    channel = build_llm_client(settings, config=config)
    assert getattr(channel, "model") == "my-model"
    qa_client = build_qa_client(settings, config=config)
    assert qa_client.model == "my-model"


def test_analysis_job_uses_owner_model_config(client, app, make_user):
    """Worker 执行任务时，分析结果记录的是账号自己的模型。"""
    from sqlalchemy import select

    from app.models import Analysis
    from app.services.llm import FakeLlmClient
    from app.worker import claim_job
    from test_analysis import create_video, submit, upload_track

    make_user("alice")
    csrf = login(client, "alice")
    owner_id = _owner_id(client)
    video_id = create_video(client, csrf)
    _track_id, segment_ids = upload_track(client, csrf, video_id)
    created = submit(client, csrf, video_id, key="owner-model-config")
    assert created.status_code == 202, created.text
    job_id = created.json()["data"]["job_id"]

    settings = Settings(
        data_dir=app.state.settings.data_dir,
        database_url=app.state.settings.database_url,
        llm_provider="deepseek",
        deepseek_api_key="sk-server-default",
        llm_model="deepseek-chat",
    )
    with app.state.session_factory() as db:
        save_user_llm_config(
            db,
            settings,
            owner_id,
            provider="custom",
            base_url="https://llm.example.test/v1",
            model="my-model",
            api_key="sk-custom",
            json_mode=True,
        )

    claimed = claim_job(app.state.session_factory)
    assert claimed == job_id
    from app.services.analysis_service import run_job

    ok = run_job(
        app.state.session_factory,
        settings,
        job_id,
        llm=FakeLlmClient(segment_ids=segment_ids),
    )
    assert ok is True
    with app.state.session_factory() as db:
        analysis = db.scalar(select(Analysis).where(Analysis.job_id == job_id))
        assert analysis is not None
        assert analysis.model == "my-model"


def test_changing_provider_does_not_reuse_previous_key(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    assert client.put(
        "/api/v1/settings/llm", json=_payload(), headers=web_headers(csrf)
    ).status_code == 200
    switched = client.put(
        "/api/v1/settings/llm",
        json={
            "provider": "ollama",
            "base_url": "http://127.0.0.1:11434/v1",
            "model": "qwen2.5:7b",
            "json_mode": False,
            "api_key": None,
        },
        headers=web_headers(csrf),
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["data"]["personal"]["key_set"] is False
    with client.app.state.session_factory() as db:
        row = db.get(UserLlmConfig, _owner_id(client))
        assert row.api_key_encrypted is None


def test_test_endpoint_returns_probe_result(client, make_user, monkeypatch):
    from app.api import settings as settings_api
    from app.services.user_llm import ProbeResult

    make_user("alice")
    csrf = login(client, "alice")
    monkeypatch.setattr(
        settings_api,
        "probe_llm_config",
        lambda config: ProbeResult(model="my-model", latency_ms=12, reply="OK"),
    )
    response = client.post(
        "/api/v1/settings/llm/test",
        json=_payload(model="my-model"),
        headers=web_headers(csrf),
    )
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data == {"ok": True, "model": "my-model", "latency_ms": 12, "reply": "OK"}


def test_probe_never_sends_server_key_to_other_base_url(
    client, app, make_user, monkeypatch
):
    from app.api import settings as settings_api
    from app.services.user_llm import ProbeResult

    make_user("alice")
    csrf = login(client, "alice")
    app.state.settings.llm_provider = "deepseek"
    app.state.settings.deepseek_api_key = "sk-server-key"
    app.state.settings.llm_base_url = "https://api.deepseek.com/v1"
    captured: list = []

    def fake_probe(config):
        captured.append(config)
        return ProbeResult(model=config.model, latency_ms=1, reply="OK")

    monkeypatch.setattr(settings_api, "probe_llm_config", fake_probe)
    other = client.post(
        "/api/v1/settings/llm/test",
        json=_payload(
            base_url="https://evil.example.test/v1",
            model="deepseek-chat",
            api_key=None,
        ),
        headers=web_headers(csrf),
    )
    assert other.status_code == 200, other.text
    assert captured[-1].api_key is None

    same = client.post(
        "/api/v1/settings/llm/test",
        json=_payload(
            base_url="https://api.deepseek.com/v1",
            model="deepseek-chat",
            api_key=None,
        ),
        headers=web_headers(csrf),
    )
    assert same.status_code == 200, same.text
    assert captured[-1].api_key == "sk-server-key"


def test_changing_base_url_does_not_reuse_previous_key(client, make_user):
    make_user("alice")
    csrf = login(client, "alice")
    first = client.put(
        "/api/v1/settings/llm",
        json=_payload(
            provider="custom",
            base_url="https://llm-a.example.test/v1",
            model="my-model",
            api_key="sk-custom-a",
        ),
        headers=web_headers(csrf),
    )
    assert first.status_code == 200, first.text
    moved = client.put(
        "/api/v1/settings/llm",
        json={
            "provider": "custom",
            "base_url": "https://llm-b.example.test/v1",
            "model": "my-model",
            "json_mode": True,
            "api_key": None,
        },
        headers=web_headers(csrf),
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["data"]["personal"]["key_set"] is False
    with client.app.state.session_factory() as db:
        row = db.get(UserLlmConfig, _owner_id(client))
        assert row.api_key_encrypted is None
