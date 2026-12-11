# 验收记录：2026-12-11

```text
验收日期：2026-12-11
Git commit / Tag：5ac0d3e（本轮 P1 改动）；真实设备验收尚未冻结
浏览器与扩展版本：真实 B 站页面未执行；Web 视口检查用 headless Edge（Chromium），
                  390×844 与 360×800；扩展未加载真实账号
模型配置：deepseek-chat（provider=deepseek，server/.env）
P0 通过数 / 总数：未汇总（真实设备项未执行，不能给出通过数）
自动化：后端 158 passed / 0 failed / 0 skipped；
        前端 pnpm test 126 passed；pnpm typecheck、pnpm build 通过
真实 B 站页面：未执行（需要真实登录 Edge + 已配对扩展）
seek：未执行 / 20
问答：资料内 19 / 20 有引用回答；资料外拒答 10 / 10；越界引用 0；异常 0
手机视口与设备：headless Edge 390×844、360×800；非真机
未解决 S0/S1：无已知 S0；真实设备链路未验收，S1 无法判定
已知限制：Safari / 微信内置浏览器未支持、未实测；真实 B 站页未测；
          导出扫描只覆盖演示库；问答质量未逐题人工判定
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

## P0-QA 失败样本

- 第 14 题「线程共享地址空间可能带来什么问题？」被拒答。
  - 数据集期望：可答（20 个资料内问题之一）。
  - 实际：当次证据包 13 段中只有「线程共享地址空间、通信成本更低」等正面描述，
    没有「共享地址空间可能带来什么问题」的证据，模型因此拒答。
  - 判定：引用未越界；属于证据不足时的正确降级。是否给种子语料补充该主题、
    或把该题改判为资料外，需要人工决定。未修改数据集以凑通过率。

## 待执行（需真实设备 / 人工）

1. 真实登录 Edge，加载扩展并配对；5 个单 P、3 个分 P、2 次站内切换；人工字幕与 AI 字幕各读一次，自动连播不串轨。
2. P0-SEEK：20 次点击章节/卡片/引用回跳，记录每次误差（目标 ≤1.5s）。
3. 390×844 与 360×800 真机走通：首页 → 视频 → 要点 → 证据 → 知识库 → 提问；本记录只有 headless Edge 视口结果。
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