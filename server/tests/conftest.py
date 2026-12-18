import pytest
from argon2 import PasswordHasher
from fastapi.testclient import TestClient

from app.core import security as security_module
from app.core.config import Settings
from app.core.security import hash_password
from app.db import Base
from app.main import create_app
from app.models import User

# 测试只验证行为，不验证工作因子；降低 Argon2 成本避免 280+ 用例被密码哈希拖慢。
security_module._PASSWORD_HASHER = PasswordHasher(
    time_cost=1, memory_cost=1024, parallelism=1
)

WEB_ORIGIN = "http://127.0.0.1:5173"
EXTENSION_ORIGIN = "chrome-extension://gfoljookdpabgjajgahknggpbeabifia"


@pytest.fixture
def app(tmp_path):
    settings = Settings(
        data_dir=tmp_path,
        database_url=f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        web_origins=WEB_ORIGIN,
        extension_origins=EXTENSION_ORIGIN,
        llm_provider="fake",
        deepseek_api_key="",
        allow_registration=True,
    )
    application = create_app(settings)
    Base.metadata.create_all(application.state.engine)
    yield application
    application.state.engine.dispose()


@pytest.fixture
def client(app):
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def make_user(app):
    def factory(username: str, password: str = "correct-password-123") -> User:
        with app.state.session_factory() as db:
            user = User(username=username, password_hash=hash_password(password))
            db.add(user)
            db.commit()
            db.refresh(user)
            return user

    return factory


def login(client: TestClient, username: str, password: str = "correct-password-123") -> str:
    response = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password},
        headers={"Origin": WEB_ORIGIN},
    )
    assert response.status_code == 200, response.text
    csrf = client.cookies.get("knowflow_csrf")
    assert csrf
    return csrf


def web_headers(csrf: str, origin: str = WEB_ORIGIN) -> dict[str, str]:
    return {"Origin": origin, "X-CSRF-Token": csrf}


def extension_headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Origin": EXTENSION_ORIGIN,
        "X-KnowFlow-Client": "extension/test",
    }


def pair_extension(client: TestClient, csrf: str) -> str:
    response = client.post(
        "/api/v1/extension/pairing-codes", headers=web_headers(csrf)
    )
    assert response.status_code == 201, response.text
    code = response.json()["data"]["code"]
    paired = client.post(
        "/api/v1/extension/pair",
        json={
            "code": code,
            "client_name": "pytest browser",
            "extension_version": "0.1.0",
        },
        headers={"Origin": EXTENSION_ORIGIN},
    )
    assert paired.status_code == 201, paired.text
    return paired.json()["data"]["token"]


@pytest.fixture
def qa_workspace(client, make_user, app):
    """单库问答上下文：一个用户 + 一个知识库（TCP 与 OS 两个视频）。"""
    from kb_helpers import seed_dataset

    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    kb_id = _create_kb(client, csrf, "问答资料库")
    _add_video(client, csrf, kb_id, dataset["tcp"]["video_id"])
    _add_video(client, csrf, kb_id, dataset["os"]["video_id"])
    return {
        "client": client,
        "app": app,
        "csrf": csrf,
        "user": user,
        "dataset": dataset,
        "kb_id": kb_id,
    }


def _create_kb(client: TestClient, csrf: str, name: str) -> str:
    response = client.post(
        "/api/v1/knowledge-bases",
        json={"name": name},
        headers=web_headers(csrf),
    )
    assert response.status_code == 201, response.text
    return response.json()["data"]["id"]


def _add_video(client: TestClient, csrf: str, kb_id: str, video_id: str) -> None:
    response = client.post(
        f"/api/v1/knowledge-bases/{kb_id}/videos",
        json={"video_id": video_id},
        headers=web_headers(csrf),
    )
    assert response.status_code in (200, 201), response.text
