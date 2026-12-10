# KnowFlow

> 把看过的 B 站视频，变成能跳回证据、能持续关联的知识库。

- 方向：TRAE AI 全国大学生创造力大赛 · 学习科研赛道
- 形态：浏览器扩展 + 响应式 Web 知识库
- 功能冻结：2026-12-16；验收：2026-12-22；提交缓冲：2026-12-23
- 当前状态：账号/配对、B 站识别、SRT/VTT、异步分析、快速/详细总结、章节、卡片、证据校验、知识库、单视频/单库/双库问答、2D 图谱、跨库候选审核、Web 控制台、知识库 Markdown/JSON 导出和页面字幕入口检测已落地；真机手机验收、备份恢复与部分真实浏览器复核仍是 P0 收尾项；用户向改造（一键读字幕 / 面板内加入知识库 / 知识库首页改版）按 `docs/17` 进行中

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
| Chrome | 支持，已有真实浏览器验收记录 |
| Edge | 支持，Edge 158 已完成真实浏览器验收 |
| Brave / 360 / Opera 等 Chromium | 理论可加载，未实测，不先写“已支持” |
| Firefox / Safari | P0 不支持 |

- 只操作当前页面 `HTMLVideoElement`，不依赖私有播放器 API。
- 不下载视频，不绕过登录、付费、反爬或 DRM。
- 无字幕视频不能分析；当前字幕走 SRT/VTT 上传，扩展只检测并提示页面字幕入口。ADR-027（`docs/17`）起增加「一键读取页面字幕」：使用用户自己的登录态读当前页可见字幕，实现完成后才对外宣称支持。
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

详细验收以 [MVP 范围与验收标准](docs/02_MVP范围与验收标准.md) 和 [演示答辩与提交清单](docs/12_演示答辩与提交清单.md) 为准。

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
| [01 产品说明书](docs/01_产品说明书.md) | 用户、场景、功能、页面、边界 |
| [02 MVP 范围与验收](docs/02_MVP范围与验收标准.md) | 哪些必须做、怎样算完成、如何降级 |
| [03 开源技术调研](docs/03_开源技术调研与复用清单.md) | 借鉴什么、哪些自研、许可怎么处理 |
| [04 系统架构](docs/04_系统架构与数据流.md) | 插件、Web、后端、Worker、模型如何协作 |
| [05 数据库设计](docs/05_数据库设计.md) | 视频、字幕、卡片、图谱、知识库、问答如何落库 |
| [06 API 契约](docs/06_API接口约定.md) | 接口、错误码、幂等与任务状态 |
| [07 前端设计](docs/07_前端页面与交互设计.md) | 插件、桌面 Web、手机 Web 的页面与状态 |
| [08 AI 与证据](docs/08_AI流水线与证据设计.md) | 字幕如何变成卡片、图谱和有依据的回答 |
| [10 测试与质量](docs/10_测试与质量评估.md) | 浏览器、seek、AI、手机如何测试 |
| [11 本地运行](docs/11_本地运行与部署.md) | 扩展加载、后端启动、Worker、局域网访问 |
| [12 演示答辩](docs/12_演示答辩与提交清单.md) | 8 分钟演示、答辩话术、提交材料 |
| [13 安全合规](docs/13_安全合规与开源许可.md) | 权限、版权、隐私、模型与第三方声明 |
| [14 验证记录](docs/14_技术验证记录.md) | 真实 Spike、通过标准、实测结果 |
| [15 决策日志](docs/15_决策与变更日志.md) | 为什么这样定、哪些已冻结 |
| [16 开发方向](docs/16_2026-12-10以后开发方向.md) | 12/10 起做什么、可用依赖、还差什么 |
| [17 用户向改造](docs/17_用户向交互改造设计.md) | 一键读字幕、面板入库、知识库改版的交互与验收 |
| [19 前端重构规格](docs/19_前端重构规格_ima式工作区.md) | ima 式工作区、可调栏宽、新品牌标与分期实施 |

历史过程稿（旧提示词、旧任务板、旧截图）不再入仓，需要时查 git 历史；`docs/screenshots/` 只保留 5 张迭代截图。

## 7. 代码结构

```text
Trae/
├─ apps/extension/   # WXT：B 站识别、侧边栏、播放器 seek、配对、分析面板
├─ apps/web/         # React：落地页 + 控制台，桌面与手机共用
├─ packages/contracts/
├─ server/           # FastAPI 单体、Worker、Alembic、pytest
└─ docs/             # 规范、验收、验证记录、ADR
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
- 真实验证写入 [技术验证记录](docs/14_技术验证记录.md)；失败与未测项不得删除或包装成成功。
