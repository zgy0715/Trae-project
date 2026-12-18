"""应用配置。

环境变量名与 docs/03_本地运行.md 一致：
DATA_DIR、DATABASE_URL、WEB_ORIGINS、EXTENSION_ORIGINS 等。
"""

from pathlib import Path
from pydantic import AliasChoices, Field

from pydantic_settings import BaseSettings, SettingsConfigDict

# app/core/config.py -> app -> server -> 仓库根目录
SERVER_DIR = Path(__file__).resolve().parents[2]
REPO_DIR = SERVER_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(REPO_DIR / ".env", SERVER_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    app_env: str = "development"
    phase: str = "task-c-analysis"
    data_dir: Path = REPO_DIR / "data"
    database_url: str | None = None
    web_origins: str = "http://127.0.0.1:5173"
    extension_origins: str = "chrome-extension://gfoljookdpabgjajgahknggpbeabifia"
    web_dist_dir: Path = REPO_DIR / "apps" / "web" / "dist"

    api_base_url: str = "http://127.0.0.1:8000/api/v1"
    session_cookie_name: str = "knowflow_session"
    csrf_cookie_name: str = "knowflow_csrf"
    session_days: int = 7
    cookie_secure: bool = Field(default=False,
        validation_alias=AliasChoices("SESSION_COOKIE_SECURE", "COOKIE_SECURE"))
    pairing_code_ttl_minutes: int = 5
    pairing_max_attempts: int = 5
    max_transcript_segments: int = 20_000
    # 自助注册：默认关闭，公网部署需显式开启；设置邀请码后必须填写正确邀请码。
    allow_registration: bool = False
    registration_invite_code: str = ""
    registration_max_attempts: int = 10
    # 登录失败按来源与账号双重限流，防止公网慢速爆破。
    login_max_attempts: int = 10
    login_window_minutes: int = 10

    llm_provider: str = "deepseek"
    deepseek_api_key: str = ""
    llm_base_url: str = "https://api.deepseek.com/v1"
    llm_model: str = "deepseek-chat"
    llm_timeout_seconds: int = 60
    llm_max_retries: int = 1
    # 不填时在 data 目录生成 .model_key，用来加密按账号保存的 API Key。
    model_key_secret: str = ""

    @property
    def llm_configured(self) -> bool:
        provider = self.llm_provider.strip().lower()
        if provider in {"ollama", "custom"}:
            return True
        return bool(self.deepseek_api_key.strip())

    @property
    def session_max_age_seconds(self) -> int:
        return self.session_days * 24 * 60 * 60

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        return f"sqlite:///{(self.data_dir / 'knowflow.db').as_posix()}"

    @property
    def allowed_web_origins(self) -> list[str]:
        return [origin.strip() for origin in self.web_origins.split(",") if origin.strip()]

    @property
    def allowed_extension_origins(self) -> list[str]:
        return [
            origin.strip() for origin in self.extension_origins.split(",") if origin.strip()
        ]

    @property
    def allowed_origins(self) -> list[str]:
        return self.allowed_web_origins + self.allowed_extension_origins
