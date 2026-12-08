from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

LIVE_DOCS = [
    ROOT / "README.md",
    ROOT / "AGENTS.md",
    ROOT / "docs/01_产品说明书.md",
    ROOT / "docs/02_MVP范围与验收标准.md",
    ROOT / "docs/07_前端页面与交互设计.md",
    ROOT / "docs/11_本地运行与部署.md",
    ROOT / "docs/12_演示答辩与提交清单.md",
    ROOT / "docs/13_安全合规与开源许可.md",
]

BANNED_CLAIMS = [
    "中文视频课程的学习助手",
    "只支持课程",
    "仅支持课程",
    "课程专用",
    "仅支持 Chrome",
    "只支持 Chrome",
    "Chrome 专用",
]


def test_live_docs_do_not_reintroduce_course_or_chrome_only_claims() -> None:
    for path in LIVE_DOCS:
        text = path.read_text(encoding="utf-8")
        for phrase in BANNED_CLAIMS:
            assert phrase not in text, f"{path.relative_to(ROOT)} 仍包含禁用表述：{phrase}"


def test_prompts_are_content_neutral() -> None:
    for relative in (
        "server/app/services/analysis_service.py",
        "server/app/services/qa.py",
    ):
        text = (ROOT / relative).read_text(encoding="utf-8")
        assert "中文视频课程" not in text
        assert "中文视频内容助手" in text


def test_readme_and_agents_state_video_scope_and_browser_matrix() -> None:
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    acceptance = (ROOT / "docs/02_MVP范围与验收标准.md").read_text(encoding="utf-8")

    for text in (readme, agents, acceptance):
        assert "任意有字幕" in text

    assert "Edge" in readme and "Chrome" in readme
    assert "Edge / Chrome" in agents
    assert "Edge / Chrome" in acceptance
    assert "Chrome/Edge" not in readme
    assert "Chrome/Edge" not in agents
