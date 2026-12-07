"""健康检查路由。

响应遵循 docs/06_API接口约定.md 的 data + request_id 包装。
"""

from fastapi import APIRouter, Request

from ..db import check_database

router = APIRouter(tags=["system"])


@router.get("/health")
def health(request: Request) -> dict:
    engine = request.app.state.engine
    settings = request.app.state.settings
    database_ok = check_database(engine)

    return {
        "data": {
            "status": "ok" if database_ok else "degraded",
            "service": "knowflow-api",
            "version": request.app.version,
            "phase": settings.phase,
            "database": "ok" if database_ok else "unavailable",
            "llm": {
                "provider": settings.llm_provider,
                "model": settings.llm_model,
                "configured": settings.llm_configured,
            },
        },
        "request_id": request.state.request_id,
    }
