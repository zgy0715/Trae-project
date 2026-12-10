"""LLM 通道：DeepSeek OpenAI 兼容接口与测试 fake。"""

from __future__ import annotations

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


def _provider_detail(response: httpx.Response) -> str:
    """从模型服务的错误响应里取出可读原因，截断后返回。

    只取 ``error.message``；不回显请求头或密钥。
    """
    try:
        body = response.json()
    except ValueError:
        return ""
    if not isinstance(body, dict):
        return ""
    error = body.get("error")
    if isinstance(error, dict):
        text = str(error.get("message") or "")
    elif isinstance(error, str):
        text = error
    else:
        text = ""
    return " ".join(text.split())[:160]


def _http_error(response: httpx.Response) -> LlmError:
    """把模型服务的 HTTP 状态拆成可诊断的错误码，而不是一律 HTTP_ERROR。"""
    status = response.status_code
    detail = _provider_detail(response)
    suffix = f"：{detail}" if detail else ""
    if status in (401, 403):
        return LlmError(
            "LLM_AUTH_FAILED", f"模型密钥无效或没有权限（HTTP {status}）{suffix}"
        )
    if status == 402:
        return LlmError(
            "LLM_INSUFFICIENT_BALANCE", f"模型账户余额不足（HTTP {status}）{suffix}"
        )
    if status == 429:
        return LlmError("LLM_RATE_LIMITED", f"模型服务限流（HTTP {status}）{suffix}")
    if status >= 500:
        return LlmError("LLM_UNAVAILABLE", f"模型服务暂时不可用（HTTP {status}）{suffix}")
    return LlmError(
        "LLM_REQUEST_REJECTED", f"模型服务拒绝了本次请求（HTTP {status}）{suffix}"
    )


@dataclass
class ChatResult:
    content: str
    prompt_tokens: int | None
    completion_tokens: int | None
    raw: str
    # OpenAI 兼容接口的结束原因；"length" 表示输出被 max_tokens 截断。
    finish_reason: str | None = None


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
    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.settings = settings
        self.model = settings.llm_model
        # 测试注入 httpx.MockTransport；生产为 None，走默认网络。
        self.transport = transport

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
                    timeout=httpx.Timeout(self.settings.llm_timeout_seconds),
                    transport=self.transport,
                ) as client:
                    response = client.post(url, json=payload, headers=headers)
                # 429 与 5xx 是暂时性的，按配置重试；其余 4xx 直接暴露具体原因。
                if response.status_code == 429 or response.status_code >= 500:
                    last_error = _http_error(response)
                    if attempt < self.settings.llm_max_retries:
                        time.sleep(0.2)
                        continue
                    raise last_error
                if response.status_code >= 400:
                    raise _http_error(response)
                body = response.json()
                choice = body["choices"][0]
                content = choice["message"]["content"]
                finish_reason = choice.get("finish_reason")
                if not isinstance(finish_reason, str):
                    finish_reason = None
                usage = body.get("usage") or {}
                return ChatResult(
                    content=content,
                    prompt_tokens=usage.get("prompt_tokens"),
                    completion_tokens=usage.get("completion_tokens"),
                    raw=response.text,
                    finish_reason=finish_reason,
                )
            except httpx.TimeoutException as exc:
                last_error = LlmError("LLM_TIMEOUT", "模型请求超时")
                if attempt < self.settings.llm_max_retries:
                    time.sleep(0.2)
                    continue
                raise last_error from exc
            except httpx.TransportError as exc:
                last_error = LlmError("LLM_UNREACHABLE", "无法连接模型服务，请检查网络或代理")
                if attempt < self.settings.llm_max_retries:
                    time.sleep(0.2)
                    continue
                raise last_error from exc
            except (KeyError, IndexError, TypeError, ValueError) as exc:
                raise LlmError("LLM_RESPONSE_INVALID", "模型响应结构不合法") from exc

        raise last_error or LlmError("LLM_UNAVAILABLE", "模型请求失败")


class FakeLlmClient:
    """测试专用：只读本地 fixtures，绝不发网络请求。"""

    def __init__(
        self,
        fixtures_dir: Path | None = None,
        *,
        responses: dict[str, list[str]] | None = None,
        errors: dict[str, list[str]] | None = None,
        finish_reasons: dict[str, list[str]] | None = None,
        segment_ids: list[str] | None = None,
    ) -> None:
        self.fixtures_dir = fixtures_dir or (
            Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "llm"
        )
        self.responses = {key: list(value) for key, value in (responses or {}).items()}
        self.errors = {key: list(value) for key, value in (errors or {}).items()}
        self.finish_reasons = {
            key: list(value) for key, value in (finish_reasons or {}).items()
        }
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
        queued_reasons = self.finish_reasons.get(purpose) or []
        finish_reason = queued_reasons.pop(0) if queued_reasons else None
        return ChatResult(
            content=content,
            prompt_tokens=len(user) // 4,
            completion_tokens=len(content) // 4,
            raw=content,
            finish_reason=finish_reason,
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
