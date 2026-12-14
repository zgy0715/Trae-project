# 验收记录：2026-12-11

```text
验收日期：2026-12-11
Git commit / Tag：ac3bd7e（体验收口最后一笔）；真实设备验收尚未冻结
浏览器与扩展版本：真实 Edge（B 站登录态、扩展已配对，版本未记录）；
                  Web 视口另用 headless Edge（Chromium）390×844 与 360×800
模型配置：deepseek-chat（provider=deepseek，server/.env）
P0 通过数 / 总数：未汇总（真机只跑部分矩阵，不能给出通过数）
自动化：后端 158 passed / 0 failed / 0 skipped；
        前端 pnpm test 126 passed；pnpm typecheck、pnpm build 通过
真实 B 站页面：部分通过——P1 / P2 识别与章节、卡片回跳已跑；
              5 单 P、3 分 P、2 次站内切换与字幕读取全矩阵未跑
seek：成功 4 / 20（章节 00:00、01:06；卡片 00:00、00:13），误差均 0.000s
问答：资料内 19 / 20 有引用回答；资料外拒答 10 / 10；越界引用 0；异常 0
手机视口与设备：真实 Edge 390×844 测 /cards；其余页为 headless Edge 390/360
未解决 S0/S1：无已知 S0/S1；真机全矩阵未跑，不能据此判定全部通过
已知限制：Safari / 微信内置浏览器未支持、未实测；真实 B 站页只跑部分视频；
          导出扫描只覆盖演示库；问答质量已人工复核但未做统计显著性评估
```

## 已执行

| 项目 | 命令 / 数据 | 结果 |
| --- | --- | --- |
| 后端测试 | `uv run --project server pytest` | 158 passed，1 warning（Starlette httpx 弃用提示） |
| 前端单测 | `pnpm test` | 126 passed |
| 类型与构建 | `pnpm typecheck`、`pnpm build` | 通过 |
| P0-QA | `scripts.qa_eval_real` 全量 30 题 | 资料内 19/20 有引用回答，资料外 10/10 拒答，越界引用 0；报告 `qa-eval-2026-12-11.json` |
| P0-QA 人工复核 | 逐条比对 19 条回答与引用原文 | 19 条均有引用原文支撑，未发现引用外断言；第 4、15 题在回答中明确声明证据不足，属保守回答；目标支持率不等同于本次结果 |
| P0-EXPORT | 演示库「计算机网络」Markdown / JSON 实际导出 | 16,166 B / 35,518 B；扫描 `api key/secret/password/bearer/authorization/cookie/csrf/session/token/sk-` 无命中；JSON 无 owner_id、无会话字段；字幕来源、章节、要点、证据齐全 |
| 手机视口 | headless Edge 390×844、360×800 | 首页、视频详情、字幕阅读器、卡片库、知识库列表/详情 `scrollWidth == innerWidth`；卡片库首屏 17 张卡片 / 3 组 |
| P1 排版 | 390×844 实测 | 字幕时间 13px、章节时间轴与证据 chip 命中区 40px；正文 tabular-nums；中文标题不再回落 SimSun |
| P0-RUN 干净环境 | 空临时目录 `alembic upgrade head`、`create_user`、应用实例（TestClient） | 迁移 0001→0010 全过；建号、登录 200；配对码 201、配对 201；扩展令牌读视频 200；健康检查 database=ok |
| P0-RUN 备份恢复 | 演示库 SQLite 在线备份到临时目录，恢复库启动应用实例 | `PRAGMA integrity_check=ok`；22 张表行数全部一致；恢复库登录、视频 8、知识库 4、learning 10 卡、JSON 导出正常 |
| 落地页孤字 | 真实 Edge 390 截图确认；修复后 headless Edge 390/360 复测 | 标题由 3 行（末行仅「识」）变为 2 行；390 两行宽 225/337px，360 为 207/311px；`scrollWidth == innerWidth` |

## 真实设备复测（2026-12-11，用户 Edge）

- **P1 天道超**：面板显示「当前视频 · P1」，播放器 ready；速览、9 章时间轴、10 张卡片均显示。
- **P2 王道 `BV1YE411D7nH?p=2`**：面板显示「当前视频 · P2」和已有速览，播放器 ready；
  上一轮「试看/未登录」是测试实例没带 B 站登录态，不是产品缺陷。
- **P0-SEEK**：章节 `00:00`、`01:06`，卡片 `00:00`、`00:13` 均跳转成功，
  插件诊断记录目标/实际一致、误差 `0.000s`。上一轮「00:00 章节点了不动」是读错元素
  （读的是章节列表时间文本），已更正，不算 bug。
- **手机 390**：`/cards` 实测 `scrollWidth = 390 = innerWidth`；首屏 3 组 17 张卡片，
  「加载更多视频（还有 4 组）」；底部 5 个 tab 均在，无横向溢出。
- **字体**：控制台真实字体栈为 `Georgia + Microsoft YaHei UI/微软雅黑`（大标题）、
  `Inter + 微软雅黑`（卡片标题），无 Songti/SimSun，实际渲染为黑体。
- **环境异常**：测试中途出现一次 `GET /api/v1/auth/me net::ERR_CONNECTION_REFUSED`
  与 `[vite] server connection lost`；复查 8000/5173 均在监听、健康检查 200、页面正常。
  属瞬断，未复现，不计入通过或失败。

## 体验收口（2026-12-11，任务 1–7）

| 改动 | commit | 验证 |
| --- | --- | --- |
| 证据栏按页显隐、账号菜单向上弹并显示基本信息、常驻产品介绍入口 | `a75c711` | `/jobs` 无证据栏与顶栏按钮；回首页恢复；rail 面板 562–848（视口 900）；390 面板 132–372 不溢出 |
| 解析队列流水线看板（Trae） | `3d49e27` | 四列计数与筛选、空列占位、390 单列无横向溢出 |
| 顶栏搜索替代独立搜索页、字幕深链、router query 修复 | `c807f67` | 后端新增 4 个搜索测试；1440 搜索 3 命中跳转 00:10；390 sheet 输入聚焦、`scrollWidth=390`；`/search` 不再有独立页 |
| 对话工作区双栏（Trae） | `c20e966` | 列表/聊天/composer；引用送全局证据栏；390 列表变抽屉 |
| 路由 View Transition、控制台环境光、背景漂移 | `5d2d1af` | 1440 切页 `vt-running` 正确加/删；reduce 下 `ambient=none`、不启动 |
| 对话无引用隐藏证据栏、移动端补「会话列表」入口 | `39b5c6a` | 无引用会话 `display:none`；有引用显示 7 条；390 抽屉 18–322、8 条会话 |
| 窄屏切页自动收起证据栏，修 768–1024 会话列表按钮被 veil 遮住 | `ac3bd7e` | 1024 有引用会话 `evidence display:none`、无 veil；768–1024 可信鼠标点击均能打开抽屉；390 进会话直接显示聊天 |

自动化：后端 **162 passed**（含新增搜索 4 项）；`pnpm test` 126 passed；
`pnpm typecheck`、`pnpm build` 通过。

以上仍为 headless Edge 视口检查，未替代真实设备验收；搜索、账号、动效与
Trae 的队列/对话改造尚未在真实 Edge 登录态下逐项复测。

## P0-QA 失败样本

- 第 14 题「线程共享地址空间可能带来什么问题？」被拒答。
  - 数据集期望：可答（20 个资料内问题之一）。
  - 实际：当次证据包 13 段中只有「线程共享地址空间、通信成本更低」等正面描述，
    没有「共享地址空间可能带来什么问题」的证据，模型因此拒答。
  - 判定：引用未越界；属于证据不足时的正确降级。是否给种子语料补充该主题、
    或把该题改判为资料外，需要人工决定。未修改数据集以凑通过率。

## 待执行（需真实设备 / 人工）

1. 真实登录 Edge，加载扩展并配对；5 个单 P、3 个分 P、2 次站内切换；人工字幕与 AI 字幕各读一次，自动连播不串轨（本轮只跑了 P1/P2 各一个）。
2. P0-SEEK：20 次点击章节/卡片/引用回跳，记录每次误差（目标 ≤1.5s；已完成 4 次，剩 16 次）。
3. 390×844 与 360×800 真机走通：首页 → 视频 → 要点 → 证据 → 知识库 → 提问（本轮真机只测了 /cards、P1/P2 识别与回跳）。
4. 大知识库 Markdown / JSON 导出体积与浏览器下载失败场景。
5. 干净环境全链路还差真实 uvicorn 启动、扩展加载、读字幕/上传、Worker 解析、问答与导出；
   本轮已完成迁移、建号、登录、配对与恢复库读取，未替代全链路演练。
6. `seed_demo --reset --analyze` 重建演示数据，录 2–3 分钟演示视频。

## 自动化基线（本次）

```text
uv run --project server pytest                158 passed
pnpm test                                     126 passed
pnpm typecheck                                通过
pnpm build                                    通过
```

## 全量复测（18:37 起，固定版本 c09f33a）

> 按「所有项目重新测试、旧通过记录不继承」执行。详细报告与原始日志在
> `data/retest-20261211/`（测试数据目录，不入仓）：`report.md`、`pytest.xml`、
> `qa-full.md`、`api-security.md`。

版本与包：HEAD `c09f33a`；三个 ZIP 的 SHA-256 与 `manifest.json` 一致；跟踪文件无改动。

自动化（本版本）：

```text
uv run --project server pytest server/tests   首轮 227 passed；约 40 分钟后重跑 1 failed
                                              （worker 进程用例，S3；同机真实 Worker 2s 领取任务，正常）
pnpm test                                     Web 36 + 扩展 132 = 168 passed
pnpm typecheck / pnpm build                   0 error / 成功
smoke_local.py                                exit 0，12 项检查全过
qa_eval_real（30 题）                          带引用 18/20；拒答 #14/#15；资料外 10/10 拒答；
                                              越界引用 0；调用异常 0
```

隔离与安全：test_b 访问 test_a 的 video/kb/thread/card/export/graph 全部 404 且无内容泄漏；
未登录 401；缺 CSRF 403；同 idempotency key 只落一个任务。55 项检查 0 失败。

真实视口（Edge/Chrome 158 headless + CDP，1440/1024/390/360 × 六页）：
24 个组合全部 `scrollWidth ≤ innerWidth`，页面 `h1` 均为对应页标题；
200% 缩放六页无横向溢出；`prefers-reduced-motion` 下进场与看板动画均为 `none`。

功能：顶栏搜索「拥塞」→ 8 命中 → 深链字幕页自动定位高亮；对话双栏 + E 编号证据栏；
108 视频 5 页分页无重复；`/jobs` 无证据栏。

真实 Edge 扩展：面板识别 `BV1YE411D7nH?p=2`（P2）通过；章节/卡片回跳 **阻塞**——
面板在 shadow DOM 中，UIA 与合成点击无法命中，回跳 0/20 记为阻塞，不是失败。

备份恢复：SQLite 在线备份 `integrity_check=ok`；恢复库独立启动、登录与 3 视频/3 知识库一致；
未做逐表行列 diff。

本轮缺陷：S2 一条（重复导入同一 BV/分 P 会用新标题覆盖已有标题，LIB-03）、S3 三条
（QA #20 引用编号缺号；DELETE 知识库 200 与其它 204 不一致；worker 进程用例重跑不可重复，测试基础设施）。
初测的弹窗焦点环、搜索框 Tab 两条经 CDP 真实按键复核为测试方法误差，已撤销。无 S0/S1。

未测：真实手机、3～5 位用户试用、Chrome 扩展、5 单 P/3 分 P/字幕降级全矩阵、慢网/断网、
30 题逐句人工核对、跨库审核 UI 全流程。

结论：**不可放行**（未满足放行条件 1、6、7）；修复两条 S2 并补齐真实设备项后复测。
