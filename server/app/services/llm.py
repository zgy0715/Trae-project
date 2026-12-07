"""LLM 通道：DeepSeek OpenAI 兼容接口与测试 fake。"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import httpx

from ..core.config import Settings


class LlmError(Exception):
    def __init__(self, code: str, detail: str) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail


@dataclass
class ChatResult:
    content: str
    prompt_tokens: int | None
    completion_tokens: int | None
    raw: str


class LlmClient(Protocol):
    def chat_json(
        self,
        *,
        system: str,
        user: str,
        purpose: str,
        max_tokens: int,
        temperature: float,
    ) -> ChatResult: ...


class DeepSeekClient:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.model = settings.llm_model

    def chat_json(
        self,
        *,
        system: str,
        user: str,
        purpose: str,
        max_tokens: int,
        temperature: float,
    ) -> ChatResult:
        if not self.settings.llm_configured:
            raise LlmError(
                "LLM_NOT_CONFIGURED",
                "未配置模型密钥，请在 server/.env 设置 DEEPSEEK_API_KEY",
            )

        url = f"{self.settings.llm_base_url.rstrip('/')}/chat/completions"
        payload = {
            "model": self.settings.llm_model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
            "stream": False,
        }
        headers = {
            "Authorization": f"Bearer {self.settings.deepseek_api_key}",
            "Content-Type": "application/json",
        }

        last_error: Exception | None = None
        for attempt in range(self.settings.llm_max_retries + 1):
            try:
                with httpx.Client(
                    timeout=httpx.Timeout(self.settings.llm_timeout_seconds)
                ) as client:
                    response = client.post(url, json=payload, headers=headers)
                if response.status_code >= 500:
                    last_error = LlmError(
                        "LLM_HTTP_ERROR",
                        f"模型服务返回 HTTP {response.status_code}",
                    )
                    if attempt < self.settings.llm_max_retries:
                        time.sleep(0.2)
                        continue
                    raise last_error
                if response.status_code >= 400:
                    raise LlmError(
                        "LLM_HTTP_ERROR",
                        f"模型服务返回 HTTP {response.status_code}",
                    )
                body = response.json()
                content = body["choices"][0]["message"]["content"]
                usage = body.get("usage") or {}
                return ChatResult(
                    content=content,
                    prompt_tokens=usage.get("prompt_tokens"),
                    completion_tokens=usage.get("completion_tokens"),
                    raw=response.text,
                )
            except httpx.TimeoutException as exc:
                last_error = LlmError("LLM_TIMEOUT", "模型请求超时")
                if attempt < self.settings.llm_max_retries:
                    time.sleep(0.2)
                    continue
                raise last_error from exc
            except httpx.TransportError as exc:
                last_error = LlmError("LLM_HTTP_ERROR", "无法连接模型服务")
                if attempt < self.settings.llm_max_retries:
                    time.sleep(0.2)
                    continue
                raise last_error from exc
            except (KeyError, IndexError, TypeError, ValueError) as exc:
                raise LlmError("LLM_HTTP_ERROR", "模型响应结构不合法") from exc

        raise last_error or LlmError("LLM_HTTP_ERROR", "模型请求失败")


class FakeLlmClient:
    """测试专用：只读本地 fixtures，绝不发网络请求。"""

    def __init__(
        self,
        fixtures_dir: Path | None = None,
        *,
        responses: dict[str, list[str]] | None = None,
        errors: dict[str, list[str]] | None = None,
        segment_ids: list[str] | None = None,
    ) -> None:
        self.fixtures_dir = fixtures_dir or (
            Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "llm"
        )
        self.responses = {key: list(value) for key, value in (responses or {}).items()}
        self.errors = {key: list(value) for key, value in (errors or {}).items()}
        self.segment_ids = segment_ids or []
        self.calls: list[str] = []

    def _render(self, content: str) -> str:
        for index, segment_id in enumerate(self.segment_ids):
            content = content.replace(f"__SEG{index}__", segment_id)
        return content

    def chat_json(
        self,
        *,
        system: str,
        user: str,
        purpose: str,
        max_tokens: int,
        temperature: float,
    ) -> ChatResult:
        self.calls.append(purpose)
        queued_errors = self.errors.get(purpose) or []
        if queued_errors:
            code = queued_errors.pop(0)
            raise LlmError(code, f"fake {code}")

        queued = self.responses.get(purpose) or []
        if queued:
            content = queued.pop(0)
        else:
            path = self.fixtures_dir / f"{purpose}.json"
            if not path.exists():
                raise LlmError("FAKE_FIXTURE_MISSING", f"缺少 fake fixture: {purpose}")
            content = path.read_text(encoding="utf-8")
        content = self._render(content)
        return ChatResult(
            content=content,
            prompt_tokens=len(user) // 4,
            completion_tokens=len(content) // 4,
            raw=content,
        )


def build_llm_client(
    settings: Settings,
    fixtures_dir: Path | None = None,
    *,
    segment_ids: list[str] | None = None,
) -> LlmClient:
    if settings.llm_provider.strip().lower() == "fake":
        return FakeLlmClient(fixtures_dir, segment_ids=segment_ids)
    if not settings.llm_configured:
        raise LlmError(
            "LLM_NOT_CONFIGURED",
            "未配置模型密钥，请在 server/.env 设置 DEEPSEEK_API_KEY",
        )
    return DeepSeekClient(settings)
