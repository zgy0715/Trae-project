"""API 响应包装。"""

from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse


def request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "req_unknown")


def envelope(data: Any, request: Request) -> dict[str, Any]:
    return {"data": data, "request_id": request_id(request)}


def json_response(
    data: Any, request: Request, status_code: int = 200
) -> JSONResponse:
    return JSONResponse(status_code=status_code, content=envelope(data, request))


def error_response(
    request: Request,
    status_code: int,
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {"code": code, "message": message, "details": details or {}},
            "request_id": request_id(request),
        },
    )
