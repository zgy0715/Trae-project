"""按账号的模型配置：预设、校验、加密与解析。

密钥只在服务端保存 Fernet 密文；接口只返回是否已设置和尾号。
"""

from __future__ import annotations

import base64
import hashlib
import ipaddress
import os
import socket
import time
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from ..core.config import Settings
from ..models import UserLlmConfig, utcnow
from .llm import (
    KEY_OPTIONAL_PROVIDERS,
    LlmConfig,
    LlmError,
    _http_error,
    server_llm_config,
)


class LlmConfigError(LlmError):
    """配置读取/解密失败；继承 LlmError，让 Worker 记录具体错误码。"""

    def __init__(self, code: str, detail: str) -> None:
        super().__init__(code, detail)


# 预设只决定默认地址/模型与是否需要 Key；用户仍可改地址和模型。
PRESETS: tuple[dict[str, object], ...] = (
    {
        "key": "deepseek",
        "label": "DeepSeek",
        "base_url": "https://api.deepseek.com/v1",
        "model": "deepseek-chat",
        "json_mode": True,
        "note": "按量计费，价格较低。",
    },
    {
        "key": "openai",
        "label": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "model": "gpt-4o-mini",
        "json_mode": True,
        "note": "需要可访问 OpenAI 的网络。",
    },
    {
        "key": "qwen",
        "label": "通义千问（百炼）",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "model": "qwen-plus",
        "json_mode": True,
        "note": "阿里云百炼 OpenAI 兼容接口。",
    },
    {
        "key": "moonshot",
        "label": "月之暗面 Kimi",
        "base_url": "https://api.moonshot.cn/v1",
        "model": "moonshot-v1-8k",
        "json_mode": True,
        "note": "长上下文按量计费。",
    },
    {
        "key": "siliconflow",
        "label": "硅基流动",
        "base_url": "https://api.siliconflow.cn/v1",
        "model": "Qwen/Qwen2.5-7B-Instruct",
        "json_mode": True,
        "note": "可用多家开源模型。",
    },
    {
        "key": "openrouter",
        "label": "OpenRouter",
        "base_url": "https://openrouter.ai/api/v1",
        "model": "openai/gpt-4o-mini",
        "json_mode": True,
        "note": "聚合多家厂商，模型名前缀因厂商而异。",
    },
    {
        "key": "ollama",
        "label": "Ollama（本地）",
        "base_url": "http://127.0.0.1:11434/v1",
        "model": "qwen2.5:7b",
        "json_mode": False,
        "note": "本机运行，不产生 API 费用；模型需先 ollama pull。",
    },
    {
        "key": "custom",
        "label": "自定义 OpenAI 兼容接口",
        "base_url": "http://127.0.0.1:8000/v1",
        "model": "",
        "json_mode": True,
        "note": "兼容 /chat/completions 的自建服务或代理。",
    },
)

PRESET_BY_KEY = {str(item["key"]): item for item in PRESETS}
_BLOCKED_HOSTS = {"169.254.169.254", "metadata.google.internal", "metadata"}


def preset_out(item: dict[str, object]) -> dict[str, object]:
    key = str(item["key"])
    return {
        **item,
        "requires_key": key not in KEY_OPTIONAL_PROVIDERS,
    }


def requires_key(provider: str) -> bool:
    return provider not in KEY_OPTIONAL_PROVIDERS


def normalize_provider(value: str) -> str:
    key = (value or "").strip().lower()
    if key not in PRESET_BY_KEY:
        raise LlmConfigError(
            "LLM_PROVIDER_INVALID", "未知的模型厂商，请从预设中选择。"
        )
    return key


def _blocked_address(raw: str, *, allow_loopback: bool) -> bool:
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        return True
    if address.version == 6 and address.ipv4_mapped is not None:
        address = address.ipv4_mapped
    if allow_loopback and address.is_loopback:
        return False
    return (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_reserved
        or address.is_multicast
        or address.is_unspecified
    )


def _targets_blocked_address(host: str, provider: str) -> bool:
    """自定义/自建地址必须落在公网；Ollama 只额外允许回环地址。

    域名在保存和每次实际请求前都会解析一次，避免把内网地址或元数据服务
    当成普通 OpenAI 兼容接口。
    """
    allow_loopback = provider == "ollama"
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        # 解析不了的目标交给请求阶段报错，不在保存时误伤尚未上线的域名。
        return False
    return any(
        _blocked_address(info[4][0], allow_loopback=allow_loopback) for info in infos
    )


def normalize_base_url(value: str, provider: str = "custom") -> str:
    text = (value or "").strip()
    if not text:
        raise LlmConfigError("LLM_BASE_URL_REQUIRED", "请填写模型接口地址。")
    if len(text) > 500:
        raise LlmConfigError("LLM_BASE_URL_INVALID", "模型接口地址过长。")
    parts = urlsplit(text)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise LlmConfigError(
            "LLM_BASE_URL_INVALID", "模型接口地址必须是 http:// 或 https:// 开头的完整 URL。"
        )
    if parts.username or parts.password:
        raise LlmConfigError("LLM_BASE_URL_INVALID", "模型接口地址不能带用户名或密码。")
    if parts.query or parts.fragment:
        raise LlmConfigError("LLM_BASE_URL_INVALID", "模型接口地址不要带查询串或锚点。")
    host = (parts.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise LlmConfigError("LLM_BASE_URL_INVALID", "模型接口地址缺少主机名。")
    if host in _BLOCKED_HOSTS:
        raise LlmConfigError("LLM_BASE_URL_INVALID", "不允许使用云元数据地址。")
    if _targets_blocked_address(host, provider):
        raise LlmConfigError(
            "LLM_BASE_URL_INVALID", "模型接口地址指向内网或保留地址，已拒绝。"
        )
    return text.rstrip("/")


def normalize_model(value: str) -> str:
    text = (value or "").strip()
    if not text:
        raise LlmConfigError("LLM_MODEL_REQUIRED", "请填写模型名。")
    if len(text) > 120:
        raise LlmConfigError("LLM_MODEL_INVALID", "模型名过长。")
    if any(ord(char) < 32 for char in text):
        raise LlmConfigError("LLM_MODEL_INVALID", "模型名包含非法字符。")
    return text


def normalize_api_key(value: str) -> str:
    text = (value or "").strip()
    if len(text) > 500:
        raise LlmConfigError("LLM_KEY_INVALID", "API Key 过长。")
    if any(ord(char) < 32 for char in text):
        raise LlmConfigError("LLM_KEY_INVALID", "API Key 包含非法字符。")
    return text


def _fernet(settings: Settings) -> Fernet:
    secret = settings.model_key_secret.strip()
    if secret:
        digest = hashlib.sha256(secret.encode("utf-8")).digest()
        return Fernet(base64.urlsafe_b64encode(digest))

    path = settings.data_dir / ".model_key"
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, "wb") as handle:
                handle.write(Fernet.generate_key())
    try:
        return Fernet(path.read_bytes().strip())
    except (OSError, ValueError) as exc:
        raise LlmConfigError(
            "LLM_CONFIG_INVALID", "模型密钥加密文件无法读取，请检查 data 目录。"
        ) from exc


def encrypt_api_key(settings: Settings, raw: str) -> str:
    return _fernet(settings).encrypt(raw.encode("utf-8")).decode("ascii")


def decrypt_api_key(settings: Settings, token: str) -> str:
    try:
        return _fernet(settings).decrypt(token.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError) as exc:
        raise LlmConfigError(
            "LLM_CONFIG_INVALID",
            "已保存的模型密钥无法解密（加密文件可能已更换），请重新填写。",
        ) from exc


def api_key_hint(raw: str) -> str:
    if len(raw) <= 8:
        return "****"
    return "…" + raw[-4:]


def config_is_ready(config: LlmConfig) -> bool:
    return config.provider in KEY_OPTIONAL_PROVIDERS or bool(config.api_key)


def resolve_llm_config(
    db: Session, settings: Settings, owner_id: str
) -> LlmConfig:
    """解析当前账号实际使用的模型配置；没有个人配置时回退服务端默认。"""
    if settings.llm_provider.strip().lower() == "fake":
        return server_llm_config(settings)
    row = db.get(UserLlmConfig, owner_id)
    if row is None:
        return server_llm_config(settings)
    api_key = (
        decrypt_api_key(settings, row.api_key_encrypted)
        if row.api_key_encrypted
        else None
    )
    return LlmConfig(
        provider=row.provider,
        base_url=normalize_base_url(row.base_url, row.provider),
        model=row.model,
        api_key=api_key,
        json_mode=bool(row.json_mode),
        source="personal",
    )


def save_user_llm_config(
    db: Session,
    settings: Settings,
    owner_id: str,
    *,
    provider: str,
    base_url: str,
    model: str,
    api_key: str | None,
    json_mode: bool,
) -> UserLlmConfig:
    provider_key = normalize_provider(provider)
    clean_base = normalize_base_url(base_url, provider_key)
    clean_model = normalize_model(model)
    row = db.get(UserLlmConfig, owner_id)
    target_changed = row is not None and (
        row.provider != provider_key or row.base_url.rstrip("/") != clean_base
    )

    clean_key: str | None = None
    if api_key is not None:
        clean_key = normalize_api_key(api_key)
        if not clean_key and requires_key(provider_key):
            raise LlmConfigError("LLM_KEY_REQUIRED", "该厂商需要填写 API Key。")
    elif (target_changed or row is None or row.api_key_encrypted is None) and requires_key(
        provider_key
    ):
        raise LlmConfigError(
            "LLM_KEY_REQUIRED", "更换厂商或接口地址后需要重新填写 API Key。"
        )

    if row is None:
        row = UserLlmConfig(owner_id=owner_id)
        db.add(row)
    row.provider = provider_key
    row.base_url = clean_base
    row.model = clean_model
    row.json_mode = bool(json_mode)
    if api_key is not None:
        row.api_key_encrypted = encrypt_api_key(settings, clean_key) if clean_key else None
        row.api_key_hint = api_key_hint(clean_key) if clean_key else None
    elif target_changed:
        # 不把上一家厂商/地址的 Key 发给新目标。
        row.api_key_encrypted = None
        row.api_key_hint = None
    row.updated_at = utcnow()
    db.commit()
    db.refresh(row)
    return row


def delete_user_llm_config(db: Session, owner_id: str) -> None:
    row = db.get(UserLlmConfig, owner_id)
    if row is not None:
        db.delete(row)
        db.commit()


@dataclass
class ProbeResult:
    model: str
    latency_ms: int
    reply: str


def probe_llm_config(
    config: LlmConfig,
    *,
    transport: httpx.BaseTransport | None = None,
    timeout: float = 12.0,
) -> ProbeResult:
    """用一次最小对话验证地址、模型与 Key；不写审计、不改配置。"""
    if not config.api_key and requires_key(config.provider):
        raise LlmError("LLM_NOT_CONFIGURED", "该厂商需要填写 API Key。")
    base_url = normalize_base_url(config.base_url, config.provider)
    url = f"{base_url}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if config.api_key:
        headers["Authorization"] = f"Bearer {config.api_key}"
    payload = {
        "model": config.model,
        "messages": [{"role": "user", "content": "只回复 OK"}],
        "max_tokens": 8,
        "temperature": 0.0,
        "stream": False,
    }
    started = time.monotonic()
    try:
        with httpx.Client(timeout=httpx.Timeout(timeout), transport=transport) as client:
            response = client.post(url, json=payload, headers=headers)
    except httpx.TimeoutException as exc:
        raise LlmError("LLM_TIMEOUT", "模型请求超时，请检查地址或网络。") from exc
    except httpx.TransportError as exc:
        raise LlmError(
            "LLM_UNREACHABLE", "无法连接模型服务，请检查地址、Ollama 是否启动或网络代理。"
        ) from exc
    if response.status_code >= 400:
        raise _http_error(response)
    try:
        content = response.json()["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise LlmError("LLM_RESPONSE_INVALID", "模型响应结构不合法。") from exc
    return ProbeResult(
        model=config.model,
        latency_ms=int((time.monotonic() - started) * 1000),
        reply=str(content)[:80],
    )
