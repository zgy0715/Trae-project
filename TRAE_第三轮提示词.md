# TRAE 第三轮开发提示词｜修复 seek 完成判定 + 落地服务端事实层

> 开工前请先执行 `git status --short --branch` 与 `git log -5 --oneline`，确认 HEAD 为 `3f3e6b5`（或审查方后续的文档提交），工作区干净。
> 本轮遵守 `AGENTS.md` 全部约束，特别是第 5 节架构不变量、第 6 节权限红线、第 9 节完成定义、第 11 节 Git 协作约定。

## 0. 上一轮的真实验收结论（不是转述，是实测）

审查方已在真实 Chrome 158.0.8127.88 无痕窗口、未登录 B 站条件下独立复核第二轮：

- `pnpm test` 5 文件 74/74 通过；`pnpm typecheck` 三包通过；`pnpm build` 成功；`uv run --project server pytest` 2 passed。
- **TV-03 通过**：真实文件对话框选择 SRT 与 VTT 均成功，质量报告正确，两者 `trackHash` 完全一致（`54513d0d4c78`），跨格式语义哈希在真实浏览器成立。
- **TV-04 失败**：真实 20 点 seek 已执行，**成功 14/20**，低于 18/20 门槛。
  - 单 P `BV1GJ411x7h7`：4/10 成功；分 P `BV1JL4y1x7xC?p=2`：10/10 成功。
  - **20 个点的物理误差全部是 0.000 秒**。6 次失败全部是“落点正确但 `completed=false`、原因跳转超时”。
- 越界拒绝、连续 seek 最终落点、SPA 分 P 切换重置、跨视频自动连播重置、不自动播放、面板不遮挡播放器，均已真实验证通过。

详细数据与截图见 `docs/14_技术验证记录.md` 的 TV-03 / TV-04 小节。**不要在本轮把 TV-04 改写成通过**，它要等修复后重测。

## 1. 本轮唯一目标

按优先级顺序完成两件事，不并行开半成品：

1. **修复 D-01：seek 完成判定在冷缓冲场景误报失败。**（必须先做完并提交）
2. **落地服务端事实层：数据库、本地登录、扩展一次性配对、视频与字幕 API。**

本轮**不做**：AI 分析、导学/章节/卡片生成、知识库 CRUD、问答、图谱、手机页面、Worker 异步任务、页面可见字幕（TV-05）。

---

## 2. 任务 A｜修复 D-01（S1，先做完再开任务 B）

### 2.1 缺陷事实

`apps/extension/lib/player-seek.ts` 的 `waitForSeek` 只在两种情况判完成：收到 `seeked` 事件，或轮询发现 `player.seeking === false`。

真实 B 站播放器在**首次跳入未缓冲区域**时：`currentTime` 被立即设为目标值，但媒体数据仍在拉取，`seeking` 在 3000 ms 内不会结束，于是走 `TIMEOUT` 分支 → `completed=false` → `success=false`。

干净复现（审查方已实测）：全新加载 `BV1GJ411x7h7`，暂停，第一次 seek 输入 180 秒 → `request #1`、目标 03:00.000、实际 03:00.000、误差 0.000s、完成否、达标是、**结果失败**、原因“跳转超时”。随后手动播放，播放器从 03:00 继续，证明落点正确。

这是产品主链路场景：用户点知识卡片跳回证据时间，长视频冷启动首次点击极易被误判失败。

### 2.2 必须采用的修复方向（不要自行改成别的语义）

**把“物理落点已达标”与“媒体已就绪”拆成两个独立事实，成功判定基于前者。**

1. 在 `LocalSeekResult` 中新增字段，保留现有字段不删：
   - `positionReached: boolean` —— 播放器物理位置已到达目标并**稳定**。
   - `mediaReady: boolean` —— 等价于现在的 `completed`（`seeked` 或 `seeking=false`）。
   - `buffering: boolean` —— `positionReached && !mediaReady`，表示已定位但仍在缓冲。
   - `completed` 字段保留，语义仍是“媒体就绪”，不得偷偷改成落点判定。
2. `positionReached` 的判定必须是**稳定采样**，不能只看一次：
   - 轮询间隔沿用 `SEEK_POLL_INTERVAL_MS = 25`；
   - 连续 **3 次**采样满足 `|currentTime − target| ≤ SEEK_TIME_EPSILON_SECONDS` 才置真；
   - 中途任何一次不满足则计数清零。这是为了防止播放器先跳到位再回弹。
3. `success` 的新定义：
   ```
   success = requestCurrent && identityMatched && positionReached
             && actualSeconds !== null && errorSeconds !== null && withinTolerance
   ```
   不再把 `mediaReady` 作为成功的必要条件。
4. 超时上限从 3000 ms 提高到 **8000 ms**（`SEEK_TIMEOUT_MS`），并且**超时不再等于失败**：
   - 超时时若 `positionReached` 为真 → `success=true`、`buffering=true`、`reason=null`；
   - 超时时若 `positionReached` 为假 → `success=false`、`reason="TIMEOUT"`。
   - 8000 ms 是工程初始值，不是实测最优值；在常量注释里写明这一点。
5. `reason` 优先级保持不变：`STALE_REQUEST` > `VIDEO_CONTEXT_MISMATCH` > 落点/超时问题 > `TOLERANCE_EXCEEDED`。`TOLERANCE_EXCEEDED` 仍然必须能让 `success=false`。
6. **不得调用 `play()`、`load()`、修改 `paused`、修改 `playbackRate` 或预加载策略来“催”缓冲。** 修复只能发生在判定逻辑上。

### 2.3 UI 必须同步

- 结果区把三态说清楚，不许再用“失败”一个词概括：
  - 成功且已就绪：`结果 成功`
  - 成功但在缓冲：`结果 成功（已定位，缓冲中）`
  - 落点未达标或超差：`结果 失败` + 原因
- 显示字段至少包含：目标、实际、误差、已定位、媒体就绪、结果、原因、requestId、generation、pageVideoKey。
- seek 记录表新增“已定位/缓冲”列或标记，历史条目同样区分三态。

### 2.4 必须新增的自动化测试（缺一不可）

1. `seeking` 长期为 `true`、`currentTime` 立即等于目标并保持稳定 → `positionReached=true`、`mediaReady=false`、`buffering=true`、`success=true`、`reason=null`。
2. 同上但采样过程中 `currentTime` 先达标后回弹到别处 → `positionReached=false`、`success=false`。
3. 8000 ms 超时且落点从未达标 → `success=false`、`reason="TIMEOUT"`。
4. 误差 3 秒且媒体已就绪 → 仍然 `success=false`、`TOLERANCE_EXCEEDED`（回归，不许被本次改动放宽）。
5. 连续两次 seek，最终物理落点属于最后一次有效请求（回归）。
6. 第三次请求替换排队项、旧排队项不写 DOM（回归）。
7. 全程未调用 `play()`、`paused` 不变（回归）。

原有 74 项测试**一条都不许删或放宽**。修改断言必须在提交信息里说明理由。

### 2.5 任务 A 的完成标准

- `pnpm test`、`pnpm typecheck`、`pnpm build` 全绿，测试总数只增不减。
- 单独提交，前缀 `fix:`，正文写清 D-01 现象、机理、改法与新增测试。
- 提交后告诉审查方，由审查方在真实浏览器重跑 20 点；**你自己不得声称 TV-04 已通过**。

---

## 3. 任务 B｜服务端事实层（阶段 2）

### 3.1 数据库与迁移

- 使用 SQLite + SQLAlchemy 2.x + Alembic，迁移脚本入库，`data/knowflow.db` 继续 gitignore。
- 至少建立以下表，字段可增不可少，所有业务表带 `owner_id`：
  - `users`：id(UUID)、username(唯一)、password_hash、created_at。**不存明文密码。**
  - `sessions`：id、user_id、expires_at、revoked_at。
  - `extension_pairings`：配对码哈希、user_id、expires_at、consumed_at（一次性）。
  - `extension_tokens`：令牌哈希、user_id、created_at、revoked_at、last_used_at。**只存哈希，不存明文令牌。**
  - `videos`：id、owner_id、platform、bvid、part_key、video_key、title、original_url、created_at；唯一约束 `(owner_id, video_key)`。
  - `subtitle_tracks`：id、owner_id、video_id、source_type(`uploaded_srt`/`uploaded_vtt`)、track_hash、file_name、segment_count、quality_json、pipeline_version、created_at；唯一约束 `(owner_id, video_id, track_hash)`。
  - `transcript_segments`：id(UUID)、owner_id、track_id、segment_index、source_block_index、start_seconds、end_seconds、raw_text、normalized_text；唯一约束 `(track_id, segment_index)`。
  - `audit_logs`：id、owner_id、action、target_type、target_id、detail_json、created_at。
- 时间字段一律来自字幕解析结果，**不得由文本长度推算，不得给无时间片段造时间**。
- 派生内容带 `pipeline_version`；原字幕与用户审核不可被重建覆盖（本轮先留出字段与约束）。

### 3.2 本地账号与 Web 会话

- 密码哈希用 `argon2-cffi` 或 `bcrypt`，二选一并在 `pyproject.toml` 声明；新增依赖必须写进文档。
- 注册接口**不公开运营**：仅提供本地初始化创建账号的方式（脚本或受保护接口），不做公开注册页。
- 登录成功后下发 `HttpOnly` + `SameSite=Lax` 会话 Cookie；提供退出与会话过期。
- 所有写接口做 CSRF 防护（双提交 Cookie 或自定义头校验，任选其一并说明）。
- 未登录访问业务接口一律 401，越权访问他人资源一律 404 或 403，**不得泄漏存在性**。

### 3.3 扩展一次性配对与令牌撤销

- Web 端生成一次性配对码（建议 8 位、5 分钟有效、用后即废、错误次数有限）。
- 扩展用配对码换取不透明令牌；令牌只在扩展侧保存，**模型 Key、数据库凭据永远不进扩展**。
- Web 端可查看并撤销令牌，撤销后立即失效。
- 配对码与令牌**不得出现在任何日志、审计明细或错误响应里**，只记录哈希前缀或事件类型。
- **权限红线**：扩展保存令牌需要新增 `storage` 权限。必须先在 `docs/15_决策与变更日志.md` 写 ADR，说明用途、范围、替代方案与风险，再改 `wxt.config.ts`。除 `storage` 外本轮不得新增任何权限，host 权限仍只保留 `https://www.bilibili.com/video/*`。
- CORS 只允许明确的 Web Origin（`http://127.0.0.1:5173`）与扩展 ID `chrome-extension://gfoljookdpabgjajgahknggpbeabifia`；**禁止带凭据的 `*`**。

### 3.4 视频与字幕 API

全部接口显式限定 `owner_id`，返回沿用现有 `{data, request_id}` 包装与结构化错误码。

- `POST /api/v1/videos`：按 `(owner_id, video_key)` 幂等 upsert，重复提交返回同一条记录，不新建。
- `GET /api/v1/videos`、`GET /api/v1/videos/{id}`：只返回当前用户的。
- `POST /api/v1/videos/{id}/transcripts`：接收扩展已解析的轨道与片段；按 `(owner_id, video_id, track_hash)` 幂等；重复提交不重复插入片段。
- `GET /api/v1/videos/{id}/transcripts`、`GET /api/v1/transcripts/{id}/segments`：返回真实落库片段，`segment_id` 为数据库 UUID。
- 片段 ID 从本地 `local:{trackHash}:{index}` 切换为数据库 UUID 时，**必须保留 `track_hash` 与 `segment_index` 的对应关系**，便于重建与比对。
- 服务端必须校验：时间非负、结束晚于开始、片段序号连续、`video_id` 属于当前用户；任一不合法整批拒绝并给出可读错误码，不做部分写入。
- 关键写操作写 `audit_logs`。

### 3.5 扩展侧接线

- 本地解析结果在用户明确点击“保存到知识库/提交”后才上传，**不自动上传**。
- 上传前必须已配对；未配对给出明确引导，不静默失败。
- 上传成功后展示服务端 `video_id` 与片段数量；失败保留本地草稿并显示错误码。
- 本轮不做 AI 分析提交，不生成卡片。

### 3.6 任务 B 的完成标准（对应 TV-06）

- Alembic 可从空库升级到最新，且可重复执行不报错。
- 自动化测试至少覆盖：登录/退出/过期、配对码一次性与过期、令牌撤销即时生效、跨账号访问被拒、非白名单 Origin 被拒、视频与字幕幂等重复提交、非法片段整批拒绝。
- `uv run --project server pytest` 全绿；`pnpm test`、`pnpm typecheck`、`pnpm build` 全绿。
- 真实 HTTP 调用记录（命令 + 响应）写入 `docs/14_技术验证记录.md` 的 TV-06，状态按实际填，不许提前写“通过”。

---

## 4. 顺带修复的小问题（审查方实测发现，随任务 A 或 B 一起提交）

| 编号 | 问题 | 要求 |
|---|---|---|
| D-02 | 证据列表渲染 `segment.rawText`（`LocalValidationSection.tsx:448`），VTT 用户直接看到 `<v 讲师>`、`<i>` 标记 | 主展示改为 `normalizedText`，`rawText` 作为可折叠原文查看；哈希与质量统计口径不变 |
| D-03 | 被取代的 seek 请求在 UI 里被直接 `return` 丢弃（`LocalValidationSection.tsx:148-153`），记录表看不到该次请求 | 记录表保留 stale 条目并标注“被取代”，但**当前结果区仍只显示最新请求**，不得让旧结果覆盖新结果 |
| D-04 | 手动“跳转”按钮 `disabled={!hasIdentity \|\| seekPending}`，但输入框 Enter 不受限，两条提交路径行为不一致 | 统一为两条路径都不禁用，靠控制器串行化保证 last-request-wins；或都禁用并说明。二选一，写进文档 |
| D-05 | 选择文件后原生控件仍显示“未选择任何文件” | 展示真实文件名与大小 |
| D-06 | `stripMusicMarkers` 只处理 `[Music]/[音乐]/（音乐）`，`[Applause]` 等仍计有效信息 | 扩展常见非语音标记集合（Applause/Laughter/掌声/笑声/背景音乐/♪ 等），集中在常量文件；不得误删正常正文 |
| D-07 | 问题列表 UI 只展示前 5 条 | 增加“展开全部”，完整列表可见 |
| D-08 | 空正文 cue 既计入 `syntacticallyValidCueCount` 分母又被隔离 | 口径可保留，但必须在 `docs/08` 或 `docs/10` 写明定义与理由 |

---

## 5. 明确不做（本轮越界即返工）

- AI 分析、导学、章节、知识卡片、问答、图谱、跨库审核。
- 知识库 CRUD、Web 视频库页面、手机响应式页面。
- Worker、异步任务队列、重试调度。
- 页面可见字幕抓取（TV-05）、CID 获取、音频捕获转写。
- 除 `storage`（且必须先写 ADR）外的任何新权限；`<all_urls>`、`tabs`、`cookies`、`scripting` 一律不加。
- Redis、PostgreSQL、Neo4j、K8s、微服务。
- 任何静态 Mock 冒充真实数据；任何虚构时间戳、虚构引用、虚构置信度。

## 6. 交付与协作要求

1. 任务 A 与任务 B **分开提交**，前缀分别为 `fix:` 和 `feat:`；小问题修复可并入对应提交但要写清。
2. 提交信息正文写实际范围、真实测试结果、未解决问题；测试失败如实保留，不许删测试或伪报通过。
3. 更新 `docs/08`、`docs/10`、`docs/11`、`docs/14`；涉及权限、架构或范围变化先写 `docs/15_决策与变更日志.md`。
4. 不添加远程仓库、不 push、不执行 `git reset --hard` / `clean -fd` / `amend` / `rebase` / force push。
5. 交接时写明：当前 HEAD、修改文件清单、真实命令与输出、未完成项、下一步。只写“已完成”不算交接。
6. 真实浏览器验收由审查方执行；你不得把“构建通过”“自动化通过”写成“真实页面已通过”。

## 7. 时间约束

今天 2026-12-07。内部节点：12-16 功能冻结、12-20 代码冻结、12-22 最终验收。任务 B 是 S0 阻断项（TV-06），优先级高于任何锦上添花的功能。**12 月 16 日后不得扩大 P0。**