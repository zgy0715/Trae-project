# TRAE 第四轮开发提示词｜关闭 D-09 + 放行服务端事实层（任务 B）

- 出具方：审查方（真实浏览器验收 + 独立跑测试）
- 日期：2026-12-07
- 对应被验收提交：`54b1925 fix: correct seek completion for cold buffering (D-01)`
- 验收记录：`docs/14_技术验证记录.md`（TV-03、TV-04 章节已按实测更新）
- 优先级：比赛官方最新规则 > 用户当轮指令 > `AGENTS.md` > 本文件

---

## 0. 第三轮真实验收结论（实测，不是转述你的汇报）

**TV-04 由“失败”改判为“通过”。D-01 关闭。**

审查方在同一台真实 Chrome 158.0.8127.88 无痕窗口、未登录 B 站、全程暂停的条件下，重载新构建后重跑了与第二轮**完全相同的 20 个目标点**：

| 项目 | 第二轮 | 第三轮 |
|---|---|---|
| 冷启动复现点（新加载 `BV1GJ411x7h7` → 暂停 → 首次 seek 180） | 失败·跳转超时 | **成功（已定位，缓冲中）**，已定位是 / 媒体就绪否 / 缓冲是 |
| 单 P `BV1GJ411x7h7` 10 点 | 4/10 | **10/10** |
| 分 P `BV1JL4y1x7xC?p=2` 10 点 | 10/10 | **10/10** |
| 合计 | 14/20（失败） | **20/20（通过）** |
| 物理误差 | 40 点全 0.000s | 40 点全 0.000s |

同时实测确认已关闭：**D-02**（证据主视图为 `normalizedText`，`<v 讲师>`/`<i>` 只在「查看原文」里出现）、**D-03**（stale 请求保留在记录表并标“被取代 / 旧请求已失效”，当前结果区只显示最后一次有效请求，物理落点属于最后一次）、**D-04**（按钮与 Enter 同路径，pending 可继续提交）、**D-05**（显示真实文件名与字节数）、**D-06**（`[Applause]`/`[掌声]` 标为 `UNINFORMATIVE_TEXT`，不计有效信息）、**D-07**（问题 8 条时出现「展开全部（共 8 条）」并可收起）。

独立命令复核（审查方本机重跑，未采信自述）：`pnpm test` **77/77**（5 文件，原 74 项未删）、`pnpm typecheck` 三包通过、`pnpm build` 成功（content.js 270.69 kB）、`uv run --project server pytest` **2 passed / 1 warning**。实读产物 manifest：MV3、host 权限仅 `https://www.bilibili.com/video/*`、**无 `permissions` 数组**，未扩权。

验收夹具已入库，可直接复算：`docs/fixtures/tv03_sample.srt`、`tv03_sample.vtt`（trackHash 同为 `54513d0d4c78`）、`tv_issues_many.vtt`（问题 8 条、信息比 66.7%）。

---

## 1. 本轮唯一目标

**先单独修完 D-09 并提交，再开任务 B（服务端事实层）。** 不碰 AI 生成、不碰知识库 CRUD、不碰图谱、不碰手机页面。

---

## 2. 任务 A′｜修复 D-09（S2，必须先做完、单独提交）

### 2.1 缺陷事实（代码级实证，真实 B 站未复现）

`apps/extension/lib/player-seek.ts` 中：

- `positionReached` 要求连续 3 次采样满足 `|currentTime − target| ≤ SEEK_TIME_EPSILON_SECONDS = 0.001`；
- 而 `success` 现在以 `positionReached` 为**必要条件**；
- 验收容差却是 `SEEK_TOLERANCE_SECONDS = 1.5`。

后果：播放器若把落点吸附到关键帧或做时间量化，落点与目标差 0.4s、1.2s 这类**明显在容差内**的值时，`positionReached` 永远为 false，最终返回 `SEEK_FAILED`——既不是成功，也不是 `TOLERANCE_EXCEEDED`。这与 `docs/02` 的“误差 ≤1.5s 即达标”口径直接冲突。

审查方临时探针实测输出（探针已删除，未留在仓库）：

```
offset=0.4 error=0.40000000000000036 withinTolerance=true positionReached=false mediaReady=true success=false reason=SEEK_FAILED
offset=1.2 error=1.1999999999999993 withinTolerance=true positionReached=false mediaReady=true success=false reason=SEEK_FAILED
```

真实 B 站两轮 40 个点落点全部精确等于目标，所以本轮 TV-04 仍判通过；但换清晰度、换平台、换播放器实现就可能触发，属于必须堵上的判定漏洞。

### 2.2 必须采用的修复方向

1. **稳定判定阈值改为容差**：`positionReached` 判定改用 `SEEK_TOLERANCE_SECONDS`（连续 3 次采样落在 `target ± 1.5s` 内即视为已定位），采样次数 3、间隔 25ms、超时 8000ms 保持不变。
2. **`SEEK_TIME_EPSILON_SECONDS = 0.001` 降级为展示用途**：只用于判断“是否精确落点”，可新增只读字段（如 `exactLanding`）供 UI 显示，**不得再作为 `success` 的必要条件**。
3. **超容差仍必须失败**：落点稳定但误差 >1.5s → `success=false`、`reason=TOLERANCE_EXCEEDED`，并在 UI 显示目标/实际/误差；不得因为“已定位”就放行。
4. **冷缓冲语义保持不变**：`buffering = positionReached && !mediaReady`；超时且落点已稳定仍为 `success=true`、`buffering=true`、`reason=null`。
5. **不得改变已通过验收的行为**：不调用 `play()`/`load()`，不改 `paused`/`playbackRate`/预加载策略；身份守卫、越界拒绝、串行化与 stale 记录、被取代不覆盖结果区，全部保持现状。

### 2.3 顺带清理（同批提交，不单独编号）

- `perform` 中 `else if (!withinTolerance)` 分支在当前阈值下不可达（0.001 < 1.5），属死代码；阈值改判后请确认该分支真正可达并被测试覆盖，否则删除。
- 3 次采样只覆盖约 75ms 窗口，其后播放器回弹不会被察觉。请在返回结果前追加一次落点复核（不引入新的等待循环），或在 `docs/08` 明确写出采样窗口边界与残余风险。二选一，写清楚选了哪个。

### 2.4 必须新增的自动化测试（缺一不可）

1. 落点偏差 0.4s、`seeked` 正常 → `positionReached=true`、`withinTolerance=true`、`success=true`、`reason=null`。
2. 落点偏差 1.2s、冷缓冲（`seeking` 长期 true）→ `success=true`、`buffering=true`、`reason=null`。
3. 落点偏差恰好 1.5s（边界含等号）→ 成功；1.5001s → `success=false`、`TOLERANCE_EXCEEDED`。
4. 落点偏差 3s → `success=false`、`TOLERANCE_EXCEEDED`，且 UI 结果结构里目标/实际/误差齐全。
5. 采样期间落点在容差内抖动（如 ±0.3s 来回）→ 按你定义的稳定语义给出确定结论，并写进测试注释。
6. 达标后回弹到容差外 → `success=false`（保留现有用例，不得删）。
7. 原有 77 项一项不许删；因语义调整需要改断言的，提交正文写明改了哪几条、为什么。

### 2.5 任务 A′ 完成标准

- `pnpm test`、`pnpm typecheck`、`pnpm build` 全绿，输出如实贴出。
- `docs/14` 的 D-09 条目更新为“已修复 + 自动化实证”，**真实浏览器复验栏如实写“未复现/待复验”，不得提前写通过**。
- 单独提交，信息形如 `fix: align seek landing threshold with acceptance tolerance (D-09)`。

---

## 3. 任务 B｜服务端事实层（现在放行）

规格**完全沿用** `TRAE_第三轮提示词.md` 第 3 节（3.1 数据库与迁移 / 3.2 本地账号与会话 / 3.3 一次性配对与撤销 / 3.4 视频与字幕 API / 3.5 扩展侧接线 / 3.6 完成标准），字段与接口契约不缩减。此处只补充本轮验收后新增的约束：

1. **顺序**：任务 A′ 提交并通过审查后，再开任务 B 的分支/提交；不要在同一提交里混装 seek 判定改动与数据库改动。
2. **权限红线不变**：新增 `storage` 前必须先在 `docs/15_决策与变更日志.md` 写 ADR（用途、范围、替代方案、风险），再改 `wxt.config.ts`。除 `storage` 外不得新增任何权限，host 权限仍只保留 `https://www.bilibili.com/video/*`，不得出现 `<all_urls>`。
3. **CORS**：只允许 `http://127.0.0.1:5173` 与 `chrome-extension://gfoljookdpabgjajgahknggpbeabifia`，禁止带凭据的 `*`。
4. **不得回退已验收行为**：TV-03、TV-04 的通过结论建立在当前解析口径与 seek 语义上。任务 B 接线时不得改动 `trackHash` 定义、`normalizedText` 规范化规则、质量阈值与 seek 判定；片段 ID 从 `local:{trackHash}:{index}` 切到数据库 UUID 时，必须保留 `track_hash` + `segment_index` 对应关系。
5. **TV-06 记录**：真实 HTTP 调用（命令 + 响应）写进 `docs/14` 的 TV-06，状态按实际填。审查方会独立重跑并做真实浏览器配对/撤销验收，未达标准如实挂失败。
6. **不上传即不落库**：本地解析结果只在用户明确点击提交后上传，不自动上传；未配对给明确引导，不静默失败。

---

## 4. 明确不做（本轮越界即返工）

- AI 分析提交、导学/章节/卡片生成、引用问答、图谱、跨库审核。
- 知识库 CRUD 页面、手机响应式改造、导出。
- 公开注册运营、多人协作、分享。
- 页面可见字幕自动获取（TV-05 仍未执行）、音频捕获转写、更多平台适配。
- 新增 Redis/PostgreSQL/Neo4j/K8s 等重基础设施。
- 为了通过测试删除失败样本、放宽权限、硬编码正确答案。

---

## 5. 交付与协作要求

1. 开工先 `git status --short --branch`、`git log -5 --oneline`；当前 HEAD 应为审查方写入第三轮验收记录后的提交，`main` 干净、无远程、不 push。
2. 任务 A′ 一个提交，任务 B 按“迁移与模型 / 认证与会话 / 配对与令牌 / 视频与字幕 API / 扩展接线”分提交，每个提交自带可复跑命令与输出。
3. 交接必须写明：当前 HEAD、改动文件、真实测试结果（含失败）、未解决问题、下一步。只写“已完成”不算交接。
4. 不执行 `git reset --hard`、`git clean -fd`、强制 checkout/restore、rebase、amend、force push；不添加远程、不 push。
5. 不提交 `node_modules`、构建产物、本地数据库、密钥、Cookie、账号资料、临时浏览器文件。

---

## 6. 时间约束

- 12-09：G1 关键验证截止（TV-06 应在此窗口内完成）。
- 12-16 功能冻结后不得扩大 P0；12-20 代码冻结；12-22 最终验收；12-23 缓冲。
- 任务 B 若超期，先保 TV-06 的登录/配对/撤销/隔离与视频字幕幂等，其余按 `docs/02` 降级，不得靠 Mock 冒充。