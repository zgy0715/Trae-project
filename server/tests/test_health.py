from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def build_client(tmp_path) -> TestClient:
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{(tmp_path / 'knowflow.db').as_posix()}",
        llm_provider="fake",
        llm_model="deepseek-chat",
        phase="task-c-analysis",
        deepseek_api_key="",
    )
    return TestClient(create_app(settings))


def test_health_reports_real_database_check(tmp_path) -> None:
    with build_client(tmp_path) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    body = response.json()
    assert body["data"]["status"] == "ok"
    assert body["data"]["database"] == "ok"
    assert body["data"]["service"] == "knowflow-api"
    assert body["request_id"].startswith("req_")
    assert response.headers["x-request-id"] == body["request_id"]
    assert (tmp_path / "knowflow.db").exists()


def test_health_response_uses_envelope(tmp_path) -> None:
    with build_client(tmp_path) as client:
        body = client.get("/api/v1/health").json()

    assert set(body) == {"data", "request_id"}
    assert body["data"]["phase"] == "task-c-analysis"
    assert body["data"]["llm"] == {
        "provider": "fake",
        "model": "deepseek-chat",
        "configured": False,
    }
    assert "key" not in str(body).lower()
