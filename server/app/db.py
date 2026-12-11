"""SQLite 引擎与会话工厂。

业务表由 Alembic 迁移创建；测试可用 metadata.create_all 建立临时库。
"""

from typing import Any, TypeVar

from sqlalchemy import Select, create_engine, event, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from app.core.errors import not_found

T = TypeVar("T", bound="Base")


class Base(DeclarativeBase):
    """后续业务模型的统一基类。"""


def create_db_engine(database_url: str) -> Engine:
    is_sqlite = database_url.startswith("sqlite")
    engine = create_engine(
        database_url,
        future=True,
        connect_args={"check_same_thread": False} if is_sqlite else {},
    )

    if is_sqlite:

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record):  # type: ignore[no-untyped-def]
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA journal_mode=WAL")
                cursor.execute("PRAGMA busy_timeout=5000")
                cursor.execute("PRAGMA foreign_keys=ON")
            finally:
                cursor.close()

    return engine


def create_session_factory(engine: Engine) -> sessionmaker:
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def check_database(engine: Engine) -> bool:
    """执行一次真实查询；失败时返回 False，而不是假装健康。"""
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception:
        return False


def owned_stmt(
    model: type[T], owner_id: str, *criteria: ColumnElement[bool]
) -> Select[tuple[T]]:
    """构造按 owner_id 隔离的单表查询语句。

    只适用于"取实体"的单表查询。多表 join、聚合计数、或带子查询的检索
    （search / qa / watchlist 那类）仍要显式写 owner 条件，别硬套这里，
    否则容易为了统一而丢掉知识库范围或 join 上的隔离。
    """
    return select(model).where(model.owner_id == owner_id, *criteria)  # type: ignore[attr-defined]


def get_owned_one(
    db: Session, model: type[T], owner_id: str, *criteria: ColumnElement[bool]
) -> T | None:
    """按 owner_id 与附加条件查询单条记录。"""
    return db.scalar(owned_stmt(model, owner_id, *criteria))


def get_owned_or_404(
    db: Session,
    model: type[T],
    owner_id: str,
    resource_id: str,
    *,
    message: str = "资源不存在。",
) -> T:
    """按主键与 owner_id 查询单条记录，不存在或越权统一返回 404。"""
    row: Any = db.scalar(owned_stmt(model, owner_id, model.id == resource_id))  # type: ignore[attr-defined]
    if row is None:
        raise not_found(message)
    return row
