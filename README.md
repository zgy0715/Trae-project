# KnowFlow

> 把看过的 B 站视频，变成能跳回证据、能持续关联的知识库。

- 方向：TRAE AI 全国大学生创造力大赛 · 学习科研赛道
- 形态：浏览器扩展 + 响应式 Web 知识库
- 功能冻结：2026-12-16；验收：2026-12-22；提交缓冲：2026-12-23
- 当前状态：核心账号/字幕/分析/证据/知识库/问答/图谱/导出链路已有实现。12 月 11 日后补齐批量 BV/链接导入、插件内建库、重分析保留个人整理、完整字幕检索与上下文追问、完整分页、账号隔离和隔离进程冒烟；首页/插件/弹层完成第一阶段打磨。2026-12-14 完成本地自动化收口与固定提交打包（后端 271、Web 40、扩展 140 通过，隔离真实进程冒烟退出 0），并新增按账号的模型配置（OpenAI 兼容厂商 / Ollama / 自定义地址，Key 服务端加密）。2026-12-15 补自助注册（默认关闭，可开邀请码）、对话页 390 修复、验收发现的顶栏对比度/Worker 状态/重复导入提示，全量测试为后端 285、Web 40、扩展 141 通过。2026-12-16 扩展默认 API 指向公网部署、解析进度轮询容忍瞬时失败，扩展测试 148 通过。2026-12-18 按全面检测报告补登录失败限流、安全响应头与 CSP（主题初始化脚本外置）、CI 工作流、后端慢用例标记与测试哈希提速；后端 290、Web 40、扩展 149 通过。真实模型、真实 B 站与手机完整矩阵、整体视觉和用户反馈仍待验收，详细状态见 [开发路线](12-11日后开发路线.md) 与 `docs/02`。

## 1. 产品是什么

KnowFlow 面向 **B 站任意有字幕的视频**，不限于课程：美食、访谈、播客、纪录片、发布会、攻略、会议录像、游戏实况都可以。

1. 在电脑 Edge / Chrome 的 B 站视频页打开插件面板（右上角浮层）。
2. 读取当前用户可见字幕，或接收用户上传的 SRT/VTT。
3. 生成快速总结、详细总结（章节）、带时间戳的要点卡片和引用问答。
4. 点击章节、卡片或引用，当前页面播放器跳回对应时间。
5. 多个视频保存到一个或多个知识库，形成可审核的 2D 概念图谱。
6. 手机打开同一响应式 Web，查看卡片、证据、知识库并继续提问。

不是三套产品：一个 FastAPI 后端、一个响应式 Web、一个轻量 MV3 扩展。

## 2. 浏览器与平台边界

| 浏览器 | 状态 |
|---|---|
| Chrome | 理论支持（同一 MV3 扩展），扩展真机未实测；Edge 158 已验证 |
| Edge | 支持，Edge 158 已完成真实浏览器验收 |
| Brave / 360 / Opera 等 Chromium | 理论可加载，未实测，不先写“已支持” |
| Firefox / Safari | P0 不支持 |

- 交付包 `manifest.json` 的 `acceptance` 字段保持保守值 pending；Edge 实测记录见 `docs/qa-real/acceptance-2026-12-15.md`，真机/读屏/多人试用仍 pending。

- 只操作当前页面 `HTMLVideoElement`，不依赖私有播放器 API。
- 不下载视频，不绕过登录、付费、反爬或 DRM。
- 无字幕视频不能分析；有字幕时一键读取（含 AI 字幕），失败再走 SRT/VTT 上传。已实现一键读取页面字幕：使用用户自己的登录态读当前页可见字幕，并按 BV 与分 P 的 cid 双重校验（`docs/04` 决策 5、15）。
- 手机只做同一 Web 的响应式界面，不做原生 App，不注入 B 站 App。

## 3. 当前验收闭环

```text
打开一个有权观看且带字幕的 B 站视频（课程或美食等均可）
  → 插件识别视频与分 P
  → 获得可见字幕或上传 SRT/VTT
  → 生成快速总结、章节、要点卡片
  → 点击章节/卡片跳回视频时间并核对原字幕
  → 保存到知识库，加入第二个相关视频
  → 查看跨视频概念聚合与 2D 图谱
  → 在 Web 当前视频/当前知识库提问，打开带时间戳引用
  → 手机网页同步查看同一张卡片
  → 导出 Markdown/JSON 知识资产
```

详细验收以 [验收标准](docs/02_验收标准.md) 为准。

## 4. 首版不做

- 3D 图谱、知识宇宙、炫技动画。
- 原生 iOS/Android App、B 站 App 内插件、浏览器外桌面端。
- 公开链接分享、多人协作、评论、组织权限。
- 完整刷题、间隔重复、课程推荐、AI 自动学习评价。
- YouTube 等更多平台；只保留 `VideoPlatformAdapter` 接口。
- PDF 通用导入、OCR/VLM、关键帧理解作为核心入口。
- Redis / PostgreSQL / Neo4j / 微服务等重基础设施。

## 5. 技术基线

- 扩展：WXT + React + TypeScript + Manifest V3。
- Web：React + TypeScript + Vite；原生 CSS token；SVG 2D 图谱；响应式布局。
- 服务端：FastAPI + SQLAlchemy 2 + Alembic + SQLite；单 Worker 任务表，不引入 Redis。
- AI：OpenAI 兼容接口（DeepSeek），结构化输出、证据包约束、服务端引用二次校验。
- 检索：证据片段范围过滤 + 字符词项排序；演示规模本地精确计算。
- 图谱：业务表推导概念与关系；确定性关系实线、AI 提议虚线；不把边权宣称成事实正确率。

## 6. 文档导航

| 文档 | 回答的问题 |
|---|---|
| [01 产品与人群](docs/01_产品与人群.md) | 是什么、给谁用、怎么用、不做什么 |
| [02 验收标准](docs/02_验收标准.md) | 怎样算完成、怎么测 |
| [03 本地运行](docs/03_本地运行.md) | 启动前后端、加载扩展、重建演示数据 |
| [04 关键决策](docs/04_关键决策.md) | 已经定死、不要再反复改的选择 |

历史过程稿（旧提示词、旧任务板、旧截图）不再入仓，需要时查 git 历史；`docs/screenshots/` 只保留 6 张迭代截图。

## 7. 代码结构

```text
Trae/
├─ apps/extension/   # WXT：B 站识别、页面字幕、播放器 seek、配对、分析面板
├─ apps/web/         # React：落地页 + 控制台，桌面与手机共用
├─ packages/contracts/
├─ server/           # FastAPI 单体、Worker、Alembic、pytest
└─ docs/             # 四篇文档 + fixtures / screenshots
```

## 8. 本地启动

```powershell
pnpm install
uv sync --project server --extra dev

uv run --project server alembic -c server/alembic.ini upgrade head
uv run --project server python server/scripts/create_user.py --username demo

# 终端 1：API
uv run --project server uvicorn app.main:app --app-dir server --host 127.0.0.1 --port 8000
# 终端 2：Worker
uv run --project server python -m app.worker
# 终端 3：Web
pnpm dev:web          # http://127.0.0.1:5173/
# 终端 4：扩展
pnpm dev:extension    # 在 chrome://extensions 或 edge://extensions 加载 .output/chrome-mv3-dev
```

测试：

```powershell
uv run --project server pytest
pnpm test
pnpm typecheck
pnpm build
```

提交前钩子（本机一次性配置）：

```powershell
git config core.hooksPath .githooks
```

`.githooks/pre-commit` 会拒绝新增或从 20 KB 以下增长到 20 KB 以上的文本文件；锁文件、`node_modules`、构建产物和二进制资源除外。已有超过 20 KB 的历史文件暂按遗留放行。

真实模型 Key 只放 `server/.env`；不提交、不写日志、不进扩展。

## 9. 时间与诚实声明

- 2026-12-16 功能冻结；12-20 代码冻结；12-22 验收、Tag、提交包；12-23 只处理上传与材料。
- 官方网站显示截止日期可能变化，以主办方最新通知为准：<https://www.trae.cn/ai-creativity>。
- 文档中的准确率、耗时、兼容数量均为验收目标，不是已有测试结果。
- 验收结果按 [验收标准](docs/02_验收标准.md) 记录；失败与未测项不得删除或包装成成功。
