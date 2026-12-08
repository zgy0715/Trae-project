# TRAE 第九轮开发提示词｜知识库 + 有引用问答 + 2D 图谱骨架

- 出具方：审查方（真实浏览器验收 + 独立跑测试 + 本轮亲自重做扩展侧边栏）
- 日期：2026-12-08
- 起始基线：`main` 上最新提交（含本轮 `feat: rebuild the extension side panel with a de-slop pass` 与上一轮 `16cba07` / `317e97e`）
- 优先级：比赛官方最新规则 > 用户当轮指令 > `AGENTS.md` > 本文件
- 对齐文档：`docs/02_MVP范围与验收标准.md` 的 P0-WEB / P0-QA / P0-GRAPH、`docs/06_API接口约定.md`、`docs/15_决策与变更日志.md` ADR-014/016

---

## 0. 上一轮验收结论（审查方实测，不是转述）

- Web 视觉重做已提交并推送：`16cba07`（样式全量重写）+ `317e97e`（记录），远程 HEAD 一致。
- 扩展侧边栏本轮由审查方亲自重做（`de-slop` 减法清单）：主视图只剩「标题 + 分 P + 播放器」「字幕」「保存到视频库」「片段（折叠）」「诊断（折叠）」，字号统一 14/15/16/19px，配色对齐 Web 米白 + 墨绿 token；`typecheck` 与 `build` 通过，`pnpm test` 82/82。
- 演示数据仍是临时库：`%TEMP%\kf9_env\knowflow.db` + `%TEMP%\kf9_seed.py` 重建（`analyses.summary_json` 必须是 `{"quick":…,"detailed":…}`，写成 `quick_summary` 前端会显示"没有生成可展示的章节"）。本机 `server/.env` 的 `DATABASE_URL` 仍指向仓库旧库，**不要拿它做验收**。
- 已知限制：TV-12 真实手机与局域网未执行；D-17（后端不裁剪重叠章节）与 D-18（真实模型可能只给 5 卡）仍需 UI 容忍。

**本轮开工前先执行**：`git status --short --branch`、`git log -5 --oneline`。工作区若有 `server/uv.lock` 变动，先 `git checkout -- server/uv.lock`，**不得提交**。

---

## 1. 本轮唯一目标

现在产品最能讲的"跨视频、可追溯"还没有落地：Web 只有视频库，没有知识库、没有问答、没有图谱。本轮把这三样补到**可演示、可测试**，分三次提交，前一次通过测试再动下一次。

| 编号 | 交付物 | 提交前缀 |
|---|---|---|
| KB-1 | 迁移 `0004_knowledge_base` + 知识库 CRUD + 成员关系 API + 证据包检索 | `feat:` |
| KB-2 | Web 知识库列表/详情、视频加入/移出、当前视频与单库问答（带引用、可跳回） | `feat:` |
| GRAPH-1 | 2D 图谱骨架：视频/概念/卡片三类节点、确定性边与 AI 提议边区分、点节点看证据 | `feat:` |

**本轮不做**：跨库候选与审核（P0-XKB，留第十轮）、双库联合问答、导出、手机专用页面（只保证响应式不溢出）、扩展侧栏拉取学习结果、3D、PDF 入口。

---

## 2. 任务 KB-1：数据模型（迁移 `0004_knowledge_base`）

只加表，不改已有表结构。所有业务表带 `owner_id`，外键默认 `ON DELETE CASCADE`，唯一约束写在表定义里。

### 2.1 `knowledge_bases`

| 字段 | 类型 | 说明 |
|---|---|---|
| id | str(36) PK | UUID |
| owner_id | FK users.id，index | |
| name | str(80) | 非空，同一 owner 内唯一 |
| description | str(500) | 可空 |
| created_at / updated_at | datetime | |

### 2.2 `knowledge_base_videos`

| 字段 | 类型 | 说明 |
|---|---|---|
| id | str(36) PK | |
| kb_id | FK knowledge_bases.id，index | |
| video_id | FK videos.id，index | |
| added_at | datetime | |
| 唯一 | `(kb_id, video_id)` | 重复加入是幂等，不报 500 |

### 2.3 `concept_relations`

| 字段 | 类型 | 说明 |
|---|---|---|
| id | str(36) PK | |
| owner_id | FK users.id，index | |
| kb_id | FK knowledge_bases.id，可空，index | 为空表示跨库关系 |
| source_kind / target_kind | str(16) | `video` / `concept` / `card` |
| source_ref / target_ref | str(128) | 节点标识：video_id、concept 规范化名、card_id |
| relation_type | str(32) | `MENTIONS` / `EVIDENCED_BY` / `RELATED_TO` / `SHARED_CONCEPT` |
| origin | str(16) | `deterministic` / `proposed` |
| status | str(16) | `active` / `proposed` / `rejected` |
| evidence_card_ids | JSON | 数组，可为空 |
| created_at | datetime | |

规则：`origin=deterministic` 只能由代码生成（卡片→视频、卡片→概念、同库同概念聚合）；AI 生成的只能是 `origin=proposed` + `status=proposed`，用户接受后才变 `active`，**不允许自动合并跨库概念**。

### 2.4 `qa_threads` / `qa_messages`

`qa_threads`：`id` / `owner_id` / `scope_type`（`video` / `kb` / `kb_pair`）/ `scope_ids`（JSON 数组）/ `created_at`。

`qa_messages`：`id` / `thread_id` / `role`（`user` / `assistant`）/ `content`（text）/ `citations`（JSON）/ `evidence_segment_ids`（JSON）/ `model` / `created_at`。

引用结构固定为：

```json
{
  "segment_id": "…",
  "video_id": "…",
  "kb_id": "…",
  "video_title": "…",
  "part_key": "1",
  "start_seconds": 12.0,
  "end_seconds": 18.5,
  "text": "原字幕文本"
}
```

---

## 3. 任务 KB-1：API 契约

全部挂在 `/api/v1` 下，走现有登录会话（Web）与 `deps.py` 的 `owner_id` 隔离。**任何按 id 取资源都必须带 `owner_id` 过滤，越权返回 404 而不是 403。**

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/knowledge-bases` | 列表，返回 `{data:{items:[{id,name,description,video_count,card_count,updated_at}]}}` |
| POST | `/knowledge-bases` | `{name,description?}`；重名 409 `KB_NAME_TAKEN` |
| GET | `/knowledge-bases/{id}` | 详情：`{id,name,description,videos:[…],concepts:[{name,card_count,video_count}]}` |
| PATCH | `/knowledge-bases/{id}` | 改名/改描述 |
| DELETE | `/knowledge-bases/{id}` | 只删库与成员关系，**不删视频、不删卡片**；响应里回 `detached_video_count` |
| POST | `/knowledge-bases/{id}/videos` | `{video_id}`；幂等，重复加入返回 200 而不是 409 |
| DELETE | `/knowledge-bases/{id}/videos/{video_id}` | 移出；该视频在别的库里仍然存在 |
| POST | `/qa` | 见下 |

`POST /qa` 请求：

```json
{ "scope": { "type": "video" | "kb", "ids": ["…"] }, "question": "…", "thread_id": "…" }
```

响应：`{data:{thread_id, answer, citations:[…], evidence_count, refused:true|false}}`。

错误码：`SCOPE_INVALID`（范围为空或不属于当前用户）、`EVIDENCE_INSUFFICIENT`（证据为 0，`refused:true` 且 `citations:[]`）、`QUESTION_TOO_LONG`（>500 字）。

---

## 4. 任务 KB-1：证据包与引用校验（这是本轮的硬约束）

1. **证据先于生成**：检索只从范围内 `analyses.status=published` 的卡片与其 `card_evidence` 片段取，按 `normalized_text` + `start_seconds` 去重，上限 40 条。
2. 组装 Evidence Pack 时给每条片段一个稳定 `segment_id` 和序号，prompt 里只允许模型用这些序号作答。
3. 模型返回后服务端二次校验，任一条不通过就丢弃该引用并记 `audit_logs`：`segment_id` 必须存在、`video_id` 必须在声明范围内、`start/end` 必须等于该片段的真实值、`kb_id` 必须匹配。
4. 校验后有效引用为 0 → 整条回答降级成 `refused:true`，`answer` 固定为"已检索到的资料不足以回答这个问题"，并列出当前范围可问的主题（取范围内出现频次最高的 5 个概念）。
5. `LLM_PROVIDER=fake` 时必须可测试：fake provider 从 Evidence Pack 里取前 2 条，拼出一句包含序号引用的固定回答，不调用网络。

题集放 `docs/fixtures/qa_eval.json`，至少 20 条资料内 + 10 条资料外，每条带 `question`、`scope`、`expect`（`answered` / `refused`）。新增 pytest 脚本跑一遍并用程序断言：**违规引用数 = 0；资料外问题 refused 至少 8/10**。不达标就改代码，**不许删坏样本**。

---

## 5. 任务 KB-2：Web 页面

- `/knowledge`：知识库列表（空态、加载、失败、重名提示），新建用对话框，不做花哨动画。
- `/knowledge/:id`：左侧视频成员（可移出），中间概念聚合列表，右侧图谱入口 + 问答入口。
- 视频详情页顶部加「加入知识库」下拉菜单，加入成功给一条轻提示；已在某库内要显示"已在「计算机网络」中"。
- 问答区固定结构：问题输入 → 回答正文 → 引用列表（每条 `视频标题 · P1 · 00:12` + 原字幕 + 「回到视频」按钮）。点引用跳 `/videos/:id?t=12`，视频页复用现有 seek。
- **样式只准用 `apps/web/src/styles.css` 已有 token**（`--ink` / `--accent` / `--bg` / `--r-pill` / `--shadow-2` / `--ease`），字号不得低于 14px，不得引入任何 UI 库或动画库，不得改成深色主题。
- **不要碰 `apps/extension/**`**：侧边栏本轮已重做并提交，改动会冲突。

---

## 6. 任务 GRAPH-1：2D 图谱

- 用 G6（`@antv/g6`，2D 模式）在知识库详情右侧渲染，画布高度 480–560px，`canvas` 必须可拖动、可缩放、可点选。
- 节点三类：`video`（圆角矩形，标题截断 18 字）、`concept`（圆形，直径按卡片数分 3 档）、`card`（小方块，默认折叠）。
- 边三类：`card→video` 与 `card→concept` 用细实线（deterministic）；`concept↔concept` 用虚线（proposed），颜色区分，图例写在画布下方一行。
- 默认只显示 video + concept；点"展开卡片"才把卡片节点加入，且在 30 个节点以内。
- 点节点或边 → 复用 `EvidenceDrawer` 显示证据片段；没有证据时明确写"待补充证据"，不许编。
- 图谱数据走 `GET /knowledge-bases/{id}/graph`，一次返回 `{nodes, edges}`，节点带 `evidence_count`，边带 `origin` 与 `evidence_card_ids`。
- 空库、只有 1 个视频、节点超过 60 个三种情况都要有降级：分别显示引导文案、单视频提示、"仅展示前 60 个节点 + 显示更多"。

---

## 7. 测试与验收（Trae 自己跑完再交）

必须新增并跑通：

- `pytest`：知识库 CRUD 8 条、成员幂等 3 条、越权 404 4 条、删除库不删视频 2 条、QA 引用校验 6 条、拒答 3 条、图谱节点边 4 条，合计 ≥ 24 条新用例；原有 41 条不许退化。
- `docs/fixtures/qa_eval.json` 的程序校验脚本必须能在 CI 里跑（`pytest -k qa_eval`）。
- Web：`pnpm -C apps/web build` 通过；若仓库已有 vitest 配置，补 3 条组件测试（空态、加入知识库、引用列表渲染）。
- 三包 `typecheck` 全绿。

逐条对照 `docs/02` 自检，写进交付说明：

- P0-WEB：列表/搜索/状态筛选/详情/重新分析/删除；建库/改名/删库；加入移出；同视频多库；移出后另一库仍可访问。
- P0-QA：当前视频与单库两种范围；引用全部来自证据包；引用能显示视频/分 P/时间/原字幕并能 seek；资料外明确拒答。
- P0-GRAPH：三类节点；默认折叠卡片；确定性/AI 提议边可区分；节点与边可打开证据；同库两视频的同一概念形成聚合且不自动合并含混概念。

---

## 8. 提交与文档

1. 三次提交分别对应 KB-1 / KB-2 / GRAPH-1，信息用 `feat:` 前缀，正文写清实际范围与测试结果。
2. 更新 `docs/06_API接口约定.md`（新接口与错误码）、`docs/14_技术验证记录.md`（自测数据 + 真实库跑过的样本数）、`docs/15_决策与变更日志.md`（若新增关系类型或图谱方案，写一条 ADR）。
3. `docs/archive/开发日记.md` 记今天的实际进展与卡点，不许写"已完成"却无可复跑命令。
4. `server/uv.lock` 若被 `uv run` 改写，提交前还原。
5. 不合并、不 rebase、不 force push；远程保持 `git@github.com:zgy0715/Trae-project.git`。

---

## 9. 验收口径（审查方下一轮会怎么查）

- 用临时库从 `0001 → 0004` 全量 `alembic upgrade head`，`alembic check` 无漂移。
- 真实 HTTP 走一遍：建两个库 → A、B 进第一库 → C 进第二库 → A 也进第二库 → 确认 `videos` 只有一条 A、`subtitle_tracks` 未翻倍 → 移出 A → 第一库仍能打开 A 的卡片。
- 真实 DeepSeek（若已配 Key）问 3 个资料内问题 + 2 个资料外问题，逐条核对引用是否真有对应字幕片段与时间戳；引用不实即判失败。
- 浏览器打开 `/knowledge/:id`：图谱能拖动缩放，点 concept 节点能看到两个视频的卡片证据，点一条虚线边能看到"待补充证据"或真实证据。
- 面板与 Web 在 1440 / 390 两档无横向溢出，字号无 `<14px`。
