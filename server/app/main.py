"""FastAPI 应用入口（模块化单体骨架）。

启动命令见仓库 README：
uv run --project server uvicorn app.main:app --app-dir server --host 127.0.0.1 --port 8000
"""

from contextlib import asynccontextmanager
import logging
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from .api.analyses import router as analyses_router
from .api.auth import router as auth_router
from .api.cards import router as cards_router
from .api.extension import router as extension_router
from .api.health import router as health_router
from .api.cross_kb import router as cross_kb_router
from .api.knowledge import router as knowledge_router
from .api.progress import router as progress_router
from .api.qa import router as qa_router
from .api.responses import error_response
from .api.search import router as search_router
from .api.settings import router as settings_router
from .api.videos import router as videos_router
from .api.video_links import router as video_links_router
from .api.watchlist import router as watchlist_router
from .core.config import Settings
from .core.errors import ApiError
from .db import create_db_engine, create_session_factory

logger = logging.getLogger("knowflow.api")

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
    "media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; "
    "frame-ancestors 'none'"
)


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
        description="KnowFlow 视频学习原型后端（Task B：账号、配对、视频与字幕事实层）",
        lifespan=lifespan,
    )
    app.state.settings = resolved_settings
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.pairing_attempts = {}
    app.state.registration_attempts = {}
    app.state.login_attempts = {}

    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-KnowFlow-Client",
            "X-CSRF-Token",
        ],
    )

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):
        request.state.request_id = f"req_{uuid4().hex}"
        response = await call_next(request)
        response.headers["X-Request-Id"] = request.state.request_id
        return response

    @app.middleware("http")
    async def apply_security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
        if request.url.scheme == "https" or resolved_settings.cookie_secure:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000")
        return response

    @app.exception_handler(ApiError)
    async def handle_api_error(request: Request, exc: ApiError):
        return error_response(
            request, exc.status_code, exc.code, exc.message, exc.details
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(request: Request, exc: RequestValidationError):
        details = [
            {"loc": list(item.get("loc", [])), "msg": item.get("msg", ""), "type": item.get("type", "")}
            for item in exc.errors()
        ]
        return error_response(
            request, 422, "VALIDATION_ERROR", "请求参数校验失败。", {"items": details}
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_error(request: Request, exc: StarletteHTTPException):
        code_map = {
            401: "AUTH_REQUIRED",
            403: "FORBIDDEN",
            404: "NOT_FOUND",
            405: "METHOD_NOT_ALLOWED",
            429: "RATE_LIMITED",
        }
        return error_response(
            request,
            exc.status_code,
            code_map.get(exc.status_code, "HTTP_ERROR"),
            str(exc.detail),
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(request: Request, exc: Exception):
        logger.exception("unhandled api error", exc_info=exc)
        return error_response(
            request, 500, "INTERNAL_ERROR", "服务器内部错误，请稍后重试。"
        )

    app.include_router(health_router, prefix="/api/v1")
    app.include_router(auth_router, prefix="/api/v1")
    app.include_router(extension_router, prefix="/api/v1")
    app.include_router(videos_router, prefix="/api/v1")
    app.include_router(video_links_router, prefix="/api/v1")
    app.include_router(progress_router, prefix="/api/v1")
    app.include_router(watchlist_router, prefix="/api/v1")
    app.include_router(analyses_router, prefix="/api/v1")
    app.include_router(cards_router, prefix="/api/v1")
    app.include_router(knowledge_router, prefix="/api/v1")
    app.include_router(cross_kb_router, prefix="/api/v1")
    app.include_router(qa_router, prefix="/api/v1")
    app.include_router(search_router, prefix="/api/v1")
    app.include_router(settings_router, prefix="/api/v1")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        """非 /api/* 的 GET 交给 Web 单页应用；dist 不存在时保持 404。"""
        if full_path == "api" or full_path.startswith("api/"):
            raise StarletteHTTPException(status_code=404, detail="Not Found")
        dist = resolved_settings.web_dist_dir
        index = dist / "index.html"
        if not index.is_file():
            raise StarletteHTTPException(status_code=404, detail="Not Found")
        if full_path:
            candidate = (dist / full_path).resolve()
            try:
                candidate.relative_to(dist.resolve())
            except ValueError:
                return FileResponse(index)
            if candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(index)

    return app


app = create_app()
