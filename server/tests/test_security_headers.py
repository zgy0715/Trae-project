from pathlib import Path

from app.main import CONTENT_SECURITY_POLICY

ROOT = Path(__file__).resolve().parents[2]


def test_security_headers_on_api_responses(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert response.headers["permissions-policy"] == "camera=(), microphone=(), geolocation=()"
    assert response.headers["content-security-policy"] == CONTENT_SECURITY_POLICY
    assert "strict-transport-security" not in response.headers


def test_hsts_header_added_when_cookie_secure(app, client):
    app.state.settings.cookie_secure = True
    response = client.get("/api/v1/health")
    assert response.headers["strict-transport-security"] == "max-age=31536000"


def test_web_index_uses_external_script_for_csp(app, client, tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text(
        '<!doctype html><script src="/theme-init.js"></script>', encoding="utf-8"
    )
    app.state.settings.web_dist_dir = dist

    response = client.get("/")
    assert response.status_code == 200
    assert response.headers["content-security-policy"] == CONTENT_SECURITY_POLICY
    assert "<script>" not in response.text

    source = (ROOT / "apps/web/index.html").read_text(encoding="utf-8")
    assert '<script src="/theme-init.js"></script>' in source
    assert "<script>" not in source
