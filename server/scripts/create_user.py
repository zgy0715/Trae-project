"""本地创建账号（不公开注册）。

用法（仓库根目录）：
uv run --project server python server/scripts/create_user.py --username demo
"""

import argparse
import getpass
import sys

from app.core.errors import ApiError
from app.core.config import Settings
from app.db import create_db_engine, create_session_factory
from app.services.auth import create_user


def main() -> int:
    parser = argparse.ArgumentParser(description="Create a local KnowFlow account")
    parser.add_argument("--username", required=True)
    parser.add_argument("--password", help="不传则交互输入")
    args = parser.parse_args()

    password = args.password or getpass.getpass("Password: ")
    settings = Settings()
    engine = create_db_engine(settings.resolved_database_url)
    session_factory = create_session_factory(engine)

    try:
        with session_factory() as db:
            user = create_user(db, args.username, password)
            db.commit()
            print(f"created user: {user.username} ({user.id})")
        return 0
    except ApiError as exc:
        print(f"{exc.code}: {exc.message}", file=sys.stderr)
        return 1
    finally:
        engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
