"""固定提交的本地交付包：源码、Web、MV3 扩展和 SHA-256 清单。"""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import shutil
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
BLOCKED_PARTS = {"node_modules", ".git", ".venv", "__pycache__"}
BLOCKED_SUFFIXES = {".db", ".sqlite", ".sqlite3", ".pem", ".key"}


def allowed(name: str) -> bool:
    parts = Path(name).parts
    base = Path(name).name
    return not (set(parts) & BLOCKED_PARTS or Path(base).suffix.lower() in BLOCKED_SUFFIXES
        or (base.startswith(".env") and base != ".env.example"))


def zip_build(directory: Path, output: Path) -> None:
    files = sorted(path for path in directory.rglob("*") if path.is_file())
    if not files:
        raise ValueError(f"构建目录为空：{directory}")
    for path in files:
        name = path.relative_to(directory).as_posix()
        if path.is_symlink() or not allowed(name):
            raise ValueError(f"构建目录含不应交付的文件：{name}")
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            archive.write(path, path.relative_to(directory).as_posix())


def git(*args: str) -> str:
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True, encoding="utf-8").strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="新的输出目录；默认 data/releases/<commit>")
    args = parser.parse_args()
    if git("status", "--porcelain", "--untracked-files=no"):
        raise SystemExit("请先提交已检查的源码，再为固定提交打包。")
    head = git("rev-parse", "HEAD")
    tracked = git("ls-tree", "-r", "--name-only", head).splitlines()
    blocked = [name for name in tracked if not allowed(name)]
    if blocked:
        raise SystemExit("源码中含不应交付的文件：" + ", ".join(blocked))
    builder = shutil.which("pnpm.cmd" if sys.platform == "win32" else "pnpm")
    if builder is None:
        raise SystemExit("未找到 pnpm，请先按运行文档安装环境。")
    subprocess.run([builder, "build"], cwd=ROOT, check=True,
        creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0)
    web = ROOT / "apps/web/dist"
    extension = ROOT / "apps/extension/.output/chrome-mv3"
    if not (web/"index.html").is_file() or not (extension/"manifest.json").is_file():
        raise SystemExit("请先执行 pnpm build。")
    manifest = json.loads((extension/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("manifest_version") != 3:
        raise SystemExit("扩展构建不是 Manifest V3。")
    if "<all_urls>" in manifest.get("host_permissions", []):
        raise SystemExit("扩展出现未经授权的全站权限，停止打包。")
    output = (args.output or ROOT/"data/releases"/head[:12]).resolve()
    if output.exists():
        raise SystemExit("输出目录已存在；请选择新目录，保留原版本可复核。")
    output.mkdir(parents=True)
    source = output/"knowflow-source.zip"
    subprocess.run(["git", "archive", "--format=zip", f"--output={source}", head], cwd=ROOT, check=True)
    zip_build(web, output/"knowflow-web.zip")
    zip_build(extension, output/"knowflow-extension-mv3.zip")
    files = [{"file": path.name, "bytes": path.stat().st_size,
        "sha256": sha256(path.read_bytes()).hexdigest()} for path in sorted(output.glob("*.zip"))]
    metadata = {"commit": head, "artifacts": files, "published": False,
        "acceptance": {"real_browser": "pending", "real_mobile": "pending", "user_feedback": "pending"}}
    (output/"manifest.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
    (output/"开始体验.md").write_text(
        "# KnowFlow 本地交付\n\n固定提交：`" + head + "`。\n\n"
        "1. 解压源码包，按 docs/03_本地运行.md 配置并启动。模型密钥由运行者提供，包内没有密钥或个人数据库。\n"
        "2. Web 包是正式静态构建，需放在 apps/web/dist，由同一个 FastAPI 服务提供；直接双击 HTML 无法完成问答。\n"
        "3. 解压扩展包，在 Edge/Chrome 开发者模式加载目录，按运行文档登记扩展 ID 并配对。\n"
        "4. 先跑隔离冒烟，再按 docs/02 中用户任务和人工矩阵体验。测试模型不能冒充真实 AI。\n\n"
        "包未发布到互联网。manifest.json 记录每个包的 SHA-256，交接时一起保留。\n",
        encoding="utf-8")
    print(json.dumps({"output": str(output), **metadata}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
