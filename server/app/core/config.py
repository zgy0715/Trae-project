"""应用配置。

环境变量名与 docs/11_本地运行与部署.md 第 4 节一致：
DATA_DIR、DATABASE_URL、WEB_ORIGINS、EXTENSION_ORIGINS 等。
"""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# app/core/config.py -> app -> server -> 仓库根目录
SERVER_DIR = Path(__file__).resolve().parents[2]
REPO_DIR = SERVER_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    data_dir: Path = REPO_DIR / "data"
    database_url: str | None = None
    web_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # 扩展 ID 只有在浏览器加载 unpacked 扩展后才能确定，未配置时不允许扩展 Origin。
    extension_origins: str = ""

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
