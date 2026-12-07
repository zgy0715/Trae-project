"""统一 API 错误。"""

from typing import Any


class ApiError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}


def auth_required() -> ApiError:
    return ApiError(401, "AUTH_REQUIRED", "请先登录或完成扩展配对。")


def not_found(message: str = "资源不存在。") -> ApiError:
    return ApiError(404, "RESOURCE_NOT_FOUND", message)
