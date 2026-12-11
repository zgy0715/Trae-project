"""健康检查路由。

响应遵循统一的 data + request_id 包装。
"""

from datetime import timezone

from fastapi import APIRouter, Request

from ..db import check_database
from ..services.worker_health import is_fresh, worker_last_seen

router = APIRouter(tags=["system"])


def _iso(value):  # type: ignore[no-untyped-def]
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


@router.get("/health")
def health(request: Request) -> dict:
    engine = request.app.state.engine
    settings = request.app.state.settings
    database_ok = check_database(engine)
    last_seen = None
    if database_ok:
        with request.app.state.session_factory() as db:
            last_seen = worker_last_seen(db)

    return {
        "data": {
            "status": "ok" if database_ok else "degraded",
            "service": "knowflow-api",
            "version": request.app.version,
            "phase": settings.phase,
            "database": "ok" if database_ok else "unavailable",
            "worker": {
                "online": database_ok and is_fresh(last_seen),
                "last_seen_at": _iso(last_seen),
            },
            "llm": {
                "provider": settings.llm_provider,
                "model": settings.llm_model,
                "configured": settings.llm_configured,
            },
        },
        "request_id": request.state.request_id,
    }
