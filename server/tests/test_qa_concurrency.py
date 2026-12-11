"""模型生成较慢时，用户仍然能保存自己的笔记。"""

from concurrent.futures import ThreadPoolExecutor
from threading import Event

from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app.models import KnowledgeCard
from app.services.qa import FakeQaClient, run_qa


def test_model_wait_does_not_hold_database_write_lock(qa_workspace):
    ctx = qa_workspace
    started = Event()
    release = Event()

    class WaitingModel(FakeQaClient):
        def answer(self, **kwargs):
            started.set()
            assert release.wait(5), "测试生成请求未被释放"
            return super().answer(**kwargs)

    def question():
        with ctx["app"].state.session_factory() as db:
            return run_qa(db, ctx["app"].state.settings, owner_id=ctx["user"].id,
                scope_type="kb", scope_ids=[ctx["kb_id"]],
                question="什么是拥塞窗口 cwnd？", client=WaitingModel())

    saved = False
    with ThreadPoolExecutor(max_workers=1) as pool:
        task = pool.submit(question)
        assert started.wait(3)
        try:
            with ctx["app"].state.session_factory() as writer:
                writer.execute(text("PRAGMA busy_timeout=100"))
                card = writer.get(KnowledgeCard, ctx["dataset"]["tcp"]["card_ids"][0])
                card.user_note = "等待回答时写下的笔记"
                try:
                    writer.commit()
                    saved = True
                except OperationalError:
                    writer.rollback()
        finally:
            release.set()
        result = task.result(timeout=5)
    assert saved, "生成请求不应在等待模型时一直占用 SQLite 写锁"
    assert result["refused"] is False
    card = ctx["client"].get(
        f"/api/v1/cards/{ctx['dataset']['tcp']['card_ids'][0]}/evidence"
    ).json()["data"]["card"]
    assert card["user_note"] == "等待回答时写下的笔记"
