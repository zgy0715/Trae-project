import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import hash_password
from app.db import Base
from app.main import create_app
from app.models import User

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
