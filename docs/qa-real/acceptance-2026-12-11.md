# 验收记录：2026-12-11

```text
验收日期：2026-12-11
Git commit / Tag：1bc3457（含落地页孤字修复）；真实设备验收尚未冻结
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