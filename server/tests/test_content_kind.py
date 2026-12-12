"""内容类型粗分与卡片库筛选。"""

from conftest import login
from kb_helpers import seed_dataset
from app.services.content_kind import infer_content_kind


def test_infer_content_kind_keeps_clear_cases_apart() -> None:
    assert infer_content_kind("王道计算机考研 操作系统") == "course"
    assert infer_content_kind("coke撞车银色！对战三化小猫") == "game"
    assert infer_content_kind("桂林米粉的家常做法") == "food"
    assert infer_content_kind("硅谷 AI 从业者访谈") == "interview"
    assert infer_content_kind("洛天依的兔子先生") == "other"


def test_cards_can_filter_learning_and_non_learning(client, make_user, app) -> None:
    user = make_user("alice")
    login(client, "alice")
    seed_dataset(app, user.id)

    all_cards = client.get("/api/v1/cards").json()["data"]
    assert all_cards["total"] > 0
    assert {item["video"]["content_kind"] for item in all_cards["items"]} == {"course"}

    learning = client.get("/api/v1/cards", params={"kind": "learning"}).json()["data"]
    assert learning["total"] == all_cards["total"]

    for kind in ("game", "food", "interview", "other"):
        filtered = client.get("/api/v1/cards", params={"kind": kind}).json()["data"]
        assert filtered["total"] == 0