"""FastAPI 应用入口（模块化单体骨架）。

启动命令见仓库 README：
uv run --project server uvicorn app.main:app --app-dir server --host 127.0.0.1 --port 8000
"""

from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from .api.health import router as health_router
from .core.config import Settings
from .db import create_db_engine, create_session_factory


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved_settings = settings or Settings()
    resolved_settings.data_dir.mkdir(parents=True, exist_ok=True)

    engine = create_db_engine(resolved_settings.resolved_database_url)
    session_factory = create_session_factory(engine)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        engine.dispose()

    app = FastAPI(
        title="KnowFlow API",
        version="0.1.0",
        description="KnowFlow 视频学习原型后端（阶段 2：仍只有健康检查骨架）",
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.engine = engine
    app.state.session_factory = session_factory

    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.allowed_web_origins
        + resolved_settings.allowed_extension_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-KnowFlow-Client"],
    )

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):
        request.state.request_id = f"req_{uuid4().hex}"
        response = await call_next(request)
        response.headers["X-Request-Id"] = request.state.request_id
        return response

    app.include_router(health_router, prefix="/api/v1")
    return app


app = create_app()
