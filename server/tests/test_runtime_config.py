from app.core.config import Settings


def test_documented_secure_cookie_environment_is_honored(monkeypatch):
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "true")
    settings = Settings(_env_file=None)
    assert settings.cookie_secure is True


def test_explicit_cookie_setting_still_works():
    assert Settings(_env_file=None, cookie_secure=True).cookie_secure is True
