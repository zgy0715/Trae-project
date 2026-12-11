"""真实模型问答评估（P0-QA）。

用固定数据集（TCP 拥塞控制 + 操作系统进程/线程两段字幕）在临时库里跑
``docs/fixtures/qa_eval.json`` 的 20 个资料内问题与 10 个资料外问题，走真实
DeepSeek 通道，逐题记录是否拒答、引用与答案原文。

用法（在 server 目录、配好 DEEPSEEK_API_KEY 后）：:

    uv run python -m scripts.qa_eval_real --out ../docs/qa-real/qa-eval.json
    uv run python -m scripts.qa_eval_real --limit 2   # 只跑前 2 题做冒烟

脚本只做程序校验（引用必须属于当次证据包与声明库、题目是否被拒答），
不判断答案质量；支持率需要另行逐条比对引用与答案后写入验收记录。
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = SERVER_DIR.parent
CASES_FILE = REPO_DIR / "docs" / "fixtures" / "qa_eval.json"

# 评估数据集与测试共用同一份种子，避免两份内容漂移。
sys.path.insert(0, str(SERVER_DIR / "tests"))

from app.core.config import Settings  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db import Base  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import KnowledgeBase, KnowledgeBaseVideo, User  # noqa: E402
from app.services.qa import DeepSeekQaClient, run_qa  # noqa: E402
from app.services.qa_model import QA_MAX_TOKENS, QA_PROMPT_VERSION, QA_TEMPERATURE  # noqa: E402
from kb_helpers import seed_dataset  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cases", type=Path, default=CASES_FILE)
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument(
        "--md-out",
        type=Path,
        default=None,
        help="另存可读的 Markdown 报告（逐题答案与引用原文）",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=0,
        help="只跑前 N 题（冒烟用）；0 表示全部",
    )
    parser.add_argument(
        "--only",
        default="",
        help="只跑指定题号，逗号分隔（1 起）；用于复现单题",
    )
    parser.add_argument("--keep", action="store_true", help="保留临时数据库")
    return parser.parse_args()


def build_workspace(data_dir: Path, database_url: str):
    """建一个只在本地临时目录存在的应用与种子数据集。"""
    settings = Settings(
        data_dir=data_dir,
        database_url=database_url,
        llm_provider="deepseek",
    )
    if not settings.llm_configured:
        raise SystemExit(
            "未配置 DEEPSEEK_API_KEY：请写入 server/.env 后再跑真实模型评估。"
        )

    app = create_app(settings)
    Base.metadata.create_all(app.state.engine)

    # SQLite 同一时刻只允许一个写事务：建用户与灌种子必须分开提交。
    with app.state.session_factory() as db:
        user = User(
            username="qa-eval",
            password_hash=hash_password("qa-eval-not-for-login"),
        )
        db.add(user)
        db.commit()
        owner_id = user.id

    dataset = seed_dataset(app, owner_id)

    with app.state.session_factory() as db:
        kb = KnowledgeBase(owner_id=owner_id, name="QA 评估资料库")
        db.add(kb)
        db.flush()
        kb_id = kb.id
        for video in (dataset["tcp"], dataset["os"]):
            db.add(
                KnowledgeBaseVideo(
                    owner_id=owner_id,
                    kb_id=kb_id,
                    video_id=video["video_id"],
                )
            )
        db.commit()

    return app, settings, owner_id, kb_id, dataset


def citation_view(citation: dict) -> dict:
    return {
        "index": citation.get("index"),
        "segment_id": citation.get("segment_id"),
        "video_title": citation.get("video_title"),
        "start_seconds": citation.get("start_seconds"),
        "end_seconds": citation.get("end_seconds"),
        "text": citation.get("text"),
    }


def source_version() -> dict:
    """报告绑定执行时的固定版本；未提交改动必须显式标明。"""
    try:
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"],
            cwd=REPO_DIR, text=True, encoding="utf-8").strip()
        dirty = subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"],
            cwd=REPO_DIR, text=True, encoding="utf-8").strip()
        return {"commit": commit, "tracked_changes": bool(dirty)}
    except (OSError, subprocess.CalledProcessError):
        return {"commit": None, "tracked_changes": None}


def render_markdown(report: dict) -> str:
    """把评估结果整理成可 review 的 Markdown（答案 + 引用原文）。"""
    lines = [
        "# 真实模型问答评估",
        "",
        f"- 生成时间：{report['generated_at']}",
        f"- 模型：{report['model']}（{report['provider']}）",
        f"- 代码：{report['source']['commit']}；未提交改动：{report['source']['tracked_changes']}",
        f"- 提示词：{report['prompt_version']}；temperature={report['temperature']}；max_tokens={report['max_tokens']}",
        f"- 题集：{report['cases_file']}",
        f"- 题集 SHA-256：{report['cases_sha256']}",
        f"- 题数：{report['total']}（资料内 {report['expected_answered']} / "
        f"资料外 {report['expected_refused']}）",
        f"- 资料内回答且带引用：{report['answered_with_citations']}"
        f"/{report['expected_answered']}",
        f"- 资料外明确拒答：{report['refused_actual']}/{report['expected_refused']}",
        f"- 越界引用：{report['invalid_citations']}；异常：{report['errors']}",
        "",
        "## 逐题结果",
        "",
        "| # | 期望 | 实际 | 引用数 | 证据数 | 耗时ms | 问题 |",
        "|---|---|---|---|---|---|---|",
    ]
    for case in report["cases"]:
        actual = "异常" if case["error"] else ("拒答" if case["refused"] else "已回答")
        question = case["question"].replace("|", "\\|")
        lines.append(
            f"| {case['index']} | {case['expect']} | {actual} | "
            f"{case['citation_count']} | {case['evidence_count']} | "
            f"{case['elapsed_ms']} | {question} |"
        )

    lines += ["", "## 答案与引用", ""]
    for case in report["cases"]:
        if case["error"]:
            status = "异常"
        elif case["refused"]:
            status = "拒答"
        else:
            status = f"{case['citation_count']} 条引用"
        lines += [f"### {case['index']}. {case['question']}（{status}）", ""]
        if case["error"]:
            lines += [f"错误：`{case['error']}`", ""]
            continue
        lines += [f"答案：{case['answer']}", ""]
        for citation in case["citations"]:
            start = citation.get("start_seconds")
            end = citation.get("end_seconds")
            stamp = f"{start:.0f}–{end:.0f}s" if start is not None and end is not None else "时间未知"
            lines.append(f"- 引用 [{citation['index']}]（{stamp}）：{citation.get('text', '')}")
        lines.append("")
    return "\n".join(lines)


def main() -> int:
    args = parse_args()
    source = source_version()
    payload = json.loads(args.cases.read_text(encoding="utf-8"))
    numbered = list(enumerate(payload["cases"], start=1))
    if args.only:
        wanted = {
            int(item) for item in args.only.split(",") if item.strip().isdigit()
        }
        numbered = [(index, case) for index, case in numbered if index in wanted]
    if args.limit:
        numbered = numbered[: args.limit]
    cases = [case for _index, case in numbered]

    work_dir = Path(tempfile.mkdtemp(prefix="knowflow-qa-eval-"))
    database = work_dir / "qa-eval.db"
    if args.keep:
        print(f"临时库：{database}")
    app, settings, owner_id, kb_id, dataset = build_workspace(
        work_dir, f"sqlite:///{database.as_posix()}"
    )
    allowed_segments = set(dataset["tcp"]["segment_ids"]) | set(
        dataset["os"]["segment_ids"]
    )

    expected_answered = sum(1 for case in cases if case["expect"] == "answered")
    expected_refused = len(cases) - expected_answered
    results: list[dict] = []
    invalid_citations = 0
    started_at = datetime.now(timezone.utc)

    try:
        with app.state.session_factory() as db:
            for ordinal, case in numbered:
                question = case["question"]
                scope_ids = [
                    kb_id if item == "__KB__" else item
                    for item in case.get("scope", {}).get("ids", [])
                ]
                began = time.monotonic()
                failed: str | None = None
                try:
                    answer = run_qa(
                        db,
                        settings,
                        owner_id=owner_id,
                        scope_type=case.get("scope", {}).get("type", "kb"),
                        scope_ids=scope_ids,
                        question=question,
                        client=DeepSeekQaClient(settings),
                    )
                except Exception as exc:  # 单题失败要记录，不能中断整轮
                    failed = f"{type(exc).__name__}: {exc}"
                    answer = {
                        "answer": "",
                        "citations": [],
                        "refused": False,
                        "evidence_count": 0,
                    }
                elapsed_ms = int((time.monotonic() - began) * 1000)

                citations = [citation_view(item) for item in answer["citations"]]
                bad = [
                    item
                    for item in citations
                    if item["segment_id"] not in allowed_segments
                ]
                invalid_citations += len(bad)
                results.append(
                    {
                        "index": ordinal,
                        "question": question,
                        "expect": case["expect"],
                        "refused": bool(answer["refused"]),
                        "citation_count": len(citations),
                        "citations": citations,
                        "answer": answer["answer"],
                        "evidence_count": answer["evidence_count"],
                        "elapsed_ms": elapsed_ms,
                        "invalid_citations": len(bad),
                        "error": failed,
                    }
                )
                status = "拒答" if answer["refused"] else f"{len(citations)} 引用"
                print(f"[{ordinal}/{len(cases)}] {status} {question}")
    finally:
        if not args.keep:
            app.state.engine.dispose()
            for path in work_dir.glob("*"):
                path.unlink(missing_ok=True)
            work_dir.rmdir()

    answered_with_citations = sum(
        1
        for item in results
        if item["expect"] == "answered" and not item["refused"] and item["citation_count"]
    )
    refused_actual = sum(
        1 for item in results if item["expect"] == "refused" and item["refused"]
    )
    errors = [item for item in results if item["error"]]

    report = {
        "generated_at": started_at.isoformat(),
        "provider": settings.llm_provider,
        "model": settings.llm_model,
        "source": source,
        "prompt_version": QA_PROMPT_VERSION,
        "temperature": QA_TEMPERATURE,
        "max_tokens": QA_MAX_TOKENS,
        "cases_file": str(args.cases),
        "cases_sha256": sha256(args.cases.read_bytes()).hexdigest(),
        "total": len(results),
        "expected_answered": expected_answered,
        "expected_refused": expected_refused,
        "answered_with_citations": answered_with_citations,
        "refused_actual": refused_actual,
        "invalid_citations": invalid_citations,
        "errors": len(errors),
        "cases": results,
    }

    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(
            json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    if args.md_out is not None:
        args.md_out.parent.mkdir(parents=True, exist_ok=True)
        args.md_out.write_text(render_markdown(report), encoding="utf-8")

    print()
    print(f"模型：{settings.llm_model}（{settings.llm_provider}）")
    print(f"资料内回答且带引用：{answered_with_citations}/{expected_answered}")
    print(f"资料外明确拒答：{refused_actual}/{expected_refused}")
    print(f"越界引用：{invalid_citations}；异常：{len(errors)}")
    if args.out is not None:
        print(f"报告：{args.out}")
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
