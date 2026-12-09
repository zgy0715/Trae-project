"""知识库确定性关系的并发同步回归。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import warnings

import pytest
from sqlalchemy import select
from sqlalchemy.exc import SAWarning

from app.models import ConceptRelation
from app.services.knowledge import ensure_deterministic_relations, get_owned_kb
from conftest import login
from kb_helpers import seed_dataset
from test_knowledge import add_video, create_kb


@pytest.fixture
def workspace(client, make_user, app):
    user = make_user("alice")
    csrf = login(client, "alice")
    dataset = seed_dataset(app, user.id)
    return {"client": client, "app": app, "csrf": csrf, "user": user, "dataset": dataset}


def test_concurrent_graph_rebuild_does_not_warn_or_duplicate(client, workspace) -> None:
    """并行详情/图谱请求不能把相同关系重复删除、重插。"""
    csrf = workspace["csrf"]
    app = workspace["app"]
    kb_id = create_kb(client, csrf, "并发图谱")
    add_video(client, csrf, kb_id, workspace["dataset"]["tcp"]["video_id"])
    add_video(client, csrf, kb_id, workspace["dataset"]["os"]["video_id"])
    response = client.get(
        f"/api/v1/knowledge-bases/{kb_id}/graph",
        params={"types": "video,concept,card"},
    )
    assert response.status_code == 200, response.text

    with app.state.session_factory() as db:
        expected_ids = set(
            db.scalars(
                select(ConceptRelation.id).where(
                    ConceptRelation.kb_id == kb_id,
                    ConceptRelation.origin == "deterministic",
                )
            ).all()
        )
    assert expected_ids

    worker_count = 6
    barrier = Barrier(worker_count)

    def rebuild() -> None:
        with app.state.session_factory() as db:
            kb = get_owned_kb(db, workspace["user"].id, kb_id)
            barrier.wait(timeout=10)
            ensure_deterministic_relations(db, kb)
            db.commit()

    with warnings.catch_warnings():
        warnings.simplefilter("error", SAWarning)
        with ThreadPoolExecutor(max_workers=worker_count) as pool:
            futures = [pool.submit(rebuild) for _ in range(worker_count)]
            for future in futures:
                future.result(timeout=20)

    with app.state.session_factory() as db:
        actual_ids = list(
            db.scalars(
                select(ConceptRelation.id).where(
                    ConceptRelation.kb_id == kb_id,
                    ConceptRelation.origin == "deterministic",
                )
            ).all()
        )
    assert len(actual_ids) == len(expected_ids)
    assert set(actual_ids) == expected_ids, "内容未变时不应随机更换所有关系 ID"
