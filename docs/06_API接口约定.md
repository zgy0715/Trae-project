# 06｜API 接口约定

- 版本：V3.0（视频插件定稿版）
- Base URL：`/api/v1`
- 格式：JSON；字幕文件使用 `multipart/form-data`
- ID：UUID 字符串；时间：ISO 8601 UTC；视频时间：秒（number）
- 长任务：`202 Accepted + job_id`，客户端轮询，不使用 WebSocket
- 契约来源：FastAPI OpenAPI 为服务端事实源；前端共享类型由它生成或做一致校验

## 1. 通用约定

### 1.1 成功响应

单对象：

```json
{
  "data": {"id": "7d5f...", "name": "计算机网络"},
  "request_id": "req_01J..."
}
```

列表：

```json
{
  "data": [],
  "meta": {"page": 1, "page_size": 20, "total": 0},
  "request_id": "req_01J..."
}
```

图谱采用游标或截断标记：

```json
{
  "data": {"nodes": [], "edges": []},
  "meta": {"next_cursor": null, "truncated": false, "limit": 200},
  "request_id": "req_01J..."
}
```

### 1.2 错误响应

```json
{
  "error": {
    "code": "VIDEO_CONTEXT_MISMATCH",
    "message": "当前页面已经切换到其他分 P，请重新识别后再操作。",
    "details": {"expected_video_id": "...", "current_video_key": "bilibili:BV...:2"}
  },
  "request_id": "req_01J..."
}
```

`message` 可展示给用户；堆栈、密钥和内部路径只能进入受保护日志。

### 1.3 状态码

| 状态码 | 用途 |
|---|---|
| 200 | 查询或同步更新成功 |
| 201 | 创建资源成功 |
| 202 | 长任务已接收 |
| 204 | 删除/退出成功，无响应体 |
| 400 | 字段或业务参数错误 |
| 401 | 未登录、令牌过期或撤销 |
| 403 | 已认证但无权执行，或 CSRF/Origin 校验失败 |
| 404 | 资源不存在；为避免越权探测也可用于他人资源 |
| 409 | 状态冲突、重复成员、幂等冲突 |
| 413 | 字幕/导出超过限制 |
| 422 | Schema 或字幕语义校验失败 |
| 429 | 请求或模型限流 |
| 500 | 未预期服务端错误 |
| 503 | 模型 Provider、Worker 等依赖不可用 |

## 2. 认证与安全

### 2.1 Web

- 使用 HttpOnly 会话 Cookie。
- 写操作校验 Origin，并采用 SameSite + CSRF Token 或等价保护。
- 公网部署必须 HTTPS 与 `Secure` Cookie。

### 2.2 扩展

```http
Authorization: Bearer <opaque-extension-token>
X-KnowFlow-Client: extension/<version>
```

- 服务端只保存令牌哈希。
- CORS 仅允许配置的扩展 Origin 和 Web Origin。
- 扩展不获取 Web 会话 Cookie，不使用模型 Key。

## 3. 认证与配对接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/login` | 本地账号登录 |
| POST | `/auth/logout` | 退出并撤销当前会话 |
| GET | `/auth/me` | 当前用户与能力状态 |
| POST | `/extension/pairing-codes` | Web 创建一次性配对码 |
| POST | `/extension/pair` | 扩展使用配对码换令牌 |
| GET | `/extension/tokens` | 当前用户扩展客户端列表 |
| DELETE | `/extension/tokens/{token_id}` | 撤销指定客户端 |

### 3.1 创建配对码

`POST /extension/pairing-codes`

```json
{
  "data": {
    "code": "<one-time-high-entropy-code>",
    "expires_at": "2026-12-08T10:10:00Z"
  },
  "request_id": "req_..."
}
```

### 3.2 扩展配对

`POST /extension/pair`

```json
{
  "code": "<one-time-code>",
  "client_name": "赵广雨的 Chrome",
  "extension_version": "0.1.0"
}
```

响应 `201`：

```json
{
  "data": {
    "token": "<shown-only-once>",
    "token_id": "uuid",
    "api_base_url": "http://localhost:8000/api/v1"
  },
  "request_id": "req_..."
}
```

令牌不写入日志；配对码失败次数需限制。

## 4. 视频与字幕接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/videos/resolve` | 根据当前页面上下文获得或创建视频 |
| GET | `/videos` | 视频库列表、搜索与状态筛选 |
| GET | `/videos/{video_id}` | 视频元数据、字幕与当前分析摘要 |
| PATCH | `/videos/{video_id}` | 更新用户可编辑名称/备注 |
| DELETE | `/videos/{video_id}` | 二次确认后删除及关联数据 |
| POST | `/videos/{video_id}/subtitle-tracks` | 上传 SRT/VTT 或提交页面可见字幕 |
| GET | `/videos/{video_id}/subtitle-tracks` | 字幕版本与质量列表 |
| GET | `/subtitle-tracks/{track_id}/segments` | 分页读取证据片段 |

### 4.1 解析当前视频

`POST /videos/resolve`

```json
{
  "platform": "bilibili",
  "platform_video_id": "BV1xx411c7XX",
  "part_key": "2",
  "cid": null,
  "part_number": 2,
  "title": "计算机网络 第 2 讲",
  "uploader_name": "示例 UP 主",
  "original_url": "https://www.bilibili.com/video/BV1xx411c7XX/?p=2",
  "client_page_key": "bilibili:BV1xx411c7XX:2"
}
```

响应：

```json
{
  "data": {
    "video_id": "uuid",
    "video_key": "bilibili:BV1xx411c7XX:2",
    "is_new": true,
    "current_analysis_id": null,
    "subtitle_status": "missing"
  },
  "request_id": "req_..."
}
```

`platform` 非已支持值返回 `PLATFORM_NOT_SUPPORTED`；未提供稳定分 P 身份时返回 `VIDEO_IDENTITY_INCOMPLETE`，不得默认写入第一分 P。

### 4.2 上传字幕文件

`POST /videos/{video_id}/subtitle-tracks`

`multipart/form-data`：

- `file`：`.srt` 或 `.vtt`。
- `language`：可选，如 `zh-CN`。
- `client_request_id`：防重复提交。

响应 `201`，包含 `track_id`、`quality_status`、`segment_count` 和 `quality_report`。

### 4.3 提交页面可见字幕

同一路径，`application/json`：

```json
{
  "source_type": "page_visible",
  "format": "json",
  "language": "zh-CN",
  "captured_at": "2026-12-08T10:00:00Z",
  "client_request_id": "uuid",
  "segments": [
    {"index": 0, "start_seconds": 12.4, "end_seconds": 15.8, "text": "今天介绍拥塞控制。"}
  ]
}
```

服务端仍按统一规则校验，不信任扩展提交的所有权与时间。来源必须明确，不得将上传字幕标成页面自动字幕。

## 5. 分析与任务接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/videos/{video_id}/analyses` | 创建导学、章节、卡片和图关系任务 |
| GET | `/videos/{video_id}/learning` | 当前已发布学习结果 |
| GET | `/videos/{video_id}/analyses` | 历史版本 |
| GET | `/analyses/{analysis_id}` | 指定版本完整结果 |
| POST | `/analyses/{analysis_id}/publish` | 将合格历史版本切为当前，需确认 |
| GET | `/jobs/{job_id}` | 任务状态、阶段、进度与错误 |
| POST | `/jobs/{job_id}/retry` | 对可重试失败任务重试 |

> 第七轮 C-1 已实现：`POST /videos/{video_id}/analyses`、`GET /videos/{video_id}/learning`、`GET /jobs/{job_id}`、`POST /jobs/{job_id}/retry`、`PATCH /cards/{card_id}`、`GET /cards/{card_id}/evidence`。`GET /videos/{video_id}/analyses`、`GET /analyses/{analysis_id}`、`POST /analyses/{analysis_id}/publish` 尚未实现，按后续任务排期。

### 5.1 创建分析

`POST /videos/{video_id}/analyses`

```json
{
  "subtitle_track_id": "uuid",
  "target_kb_id": "uuid",
  "idempotency_key": "extension:uuid",
  "client_page_key": "bilibili:BV1xx411c7XX:2"
}
```

响应 `202`：

```json
{
  "data": {
    "job_id": "uuid",
    "analysis_id": null,
    "status": "queued",
    "poll_after_ms": 1500
  },
  "request_id": "req_..."
}
```

创建任务时 `analysis_id` 为 `null`，任务成功后再通过 `GET /jobs/{job_id}` 的 `result.analysis_id` 取得；失败任务不留下空壳 analysis。`target_kb_id` 本轮按契约接收但暂不落库，知识库范围在 Task D 接入。

同一幂等键返回原任务（`200`）；同键不同请求体返回 `409 IDEMPOTENCY_CONFLICT`；同一视频已有 `queued` 或 `running` 任务时返回该任务（`200`）；`client_page_key` 与视频不一致返回 `409 VIDEO_CONTEXT_MISMATCH`；无可用字幕返回 `422 SUBTITLE_NOT_FOUND`。未配置模型 Key 时任务以 `failed + LLM_NOT_CONFIGURED` 返回，不进入队列。

### 5.2 任务状态

```json
{
  "data": {
    "id": "uuid",
    "job_type": "video_analysis",
    "status": "processing",
    "stage": "validating",
    "progress": 0.82,
    "attempts": 1,
    "error": null,
    "result": {"analysis_id": "uuid"}
  },
  "request_id": "req_..."
}
```

进度是阶段估算，不伪装模型内部精确百分比；无法估计时 `progress=null`，只显示阶段。`GET /jobs/{job_id}` 还返回 `max_attempts`、`created_at`、`started_at`、`finished_at`；数据库中的 `running` 对外统一映射为 `processing`。仅 `failed` 且 `attempts < max_attempts` 的任务可调用重试，否则返回 `409 JOB_NOT_RETRYABLE`。

### 5.3 学习结果

`GET /videos/{video_id}/learning`

```json
{
  "data": {
    "video": {"id": "uuid", "title": "...", "video_key": "bilibili:BV...:2"},
    "analysis": {"id": "uuid", "pipeline_version": "v1", "status": "succeeded"},
    "quick_summary": {
      "headline": "这一讲用可达窗口解释 TCP 拥塞控制为什么必须存在",
      "bullets": ["慢启动每 RTT 翻倍", "拥塞避免线性增长", "超时后窗口回到 1"],
      "key_terms": ["cwnd", "ssthresh", "AIMD"]
    },
    "detailed_summary": {
      "overview": "300–500 字总览，必须来自字幕内容，不得补充视频外知识。",
      "chapters": [
        {
          "index": 1,
          "title": "为什么需要拥塞控制",
          "summary": "章节讲解…",
          "start_seconds": 5.0,
          "end_seconds": 42.6,
          "evidence": [
            {"segment_id": "uuid", "start_seconds": 5.0, "end_seconds": 9.4, "text": "..."}
          ]
        }
      ]
    },
    "cards": [
      {
        "id": "uuid",
        "type": "concept",
        "title": "拥塞控制",
        "explanation": "...",
        "key_points": [],
        "status": "suggested",
        "starred": false,
        "user_title": null,
        "user_note": null,
        "evidence": [
          {"segment_id": "uuid", "start_seconds": 12.4, "end_seconds": 15.8, "text": "..."}
        ]
      }
    ],
    "warnings": []
  },
  "request_id": "req_..."
}
```

`quick_summary` 即产品界面的「快速总结」，用于列表与详情首屏；`detailed_summary` 即「详细总结」，含章节与章节证据。两档都只表达字幕内容，章节与卡片的时间只能取自 `segment_id` 对应片段，**不接受模型自报时间**。`cards[].status` 取 `suggested | published | hidden`；`starred` 与 `user_*` 为用户字段，AI 生成值为 `null`。`cards` 数组**不含 `status=hidden`** 的卡片；`GET /cards/{card_id}/evidence` 仍可读取已隐藏卡片，供用户恢复。

实现补充：`video` 对象还包含 `part_number` 与 `original_url`，供证据抽屉跳回原视频；`analysis.status` 固定为 `published`，`model` 记录实际使用的模型名（fake 通道为 `fake`）。无已发布版本时返回 `200`，`analysis` 与 `quick_summary` 为 `null`，`detailed_summary` 为 `{"overview":"","chapters":[]}`，`cards` 与 `warnings` 为空数组。`warnings` 是字符串数组，记录被丢弃的章节或卡片原因。章节当前按开始时间排序，但叠章检测尚未实现（见 D-17），UI 需容忍相邻章节时间区间重叠。

### 5.4 卡片更新

| 方法 | 路径 | 说明 |
|---|---|---|
| PATCH | `/cards/{card_id}` | 编辑用户字段、收藏或隐藏 |
| GET | `/cards/{card_id}/evidence` | 完整证据与视频上下文 |

`PATCH /cards/{card_id}` 请求体（只允许这些字段，全部可选，至少传一个）：

```json
{
  "user_title": "我自己起的标题",
  "user_explanation": null,
  "user_note": "复习时注意这里",
  "starred": true,
  "status": "published"
}
```

只允许修改 `user_title`、`user_explanation`、`user_note`、`starred`、`status`；AI 原值和原字幕不可通过此接口覆盖。未授权访问他人卡片返回 404，不泄露存在性。空对象返回 `400 INVALID_CARD_PATCH`；出现上述五个字段之外的字段返回 `422 VALIDATION_ERROR`。`GET /cards/{card_id}/evidence` 返回 `{"card": {...含完整 evidence...}, "video": {...}}`。

### 5.5 视频列表

`GET /videos?limit=20&offset=0&q=&status=`

```json
{
  "data": {
    "items": [
      {
        "id": "uuid",
        "title": "计算机网络 第 2 讲",
        "video_key": "bilibili:BV1xx411c7XX:2",
        "part_number": 2,
        "duration_seconds": 165.0,
        "segment_count": 12,
        "subtitle_status": "ready",
        "analysis_status": "succeeded",
        "active_job": null,
        "quick_summary": {"headline": "…", "bullets": ["…"], "key_terms": ["…"]},
        "updated_at": "2026-12-08T10:00:00Z"
      }
    ],
    "total": 1,
    "limit": 20,
    "offset": 0
  },
  "request_id": "req_..."
}
```

`analysis_status` 取 `none | queued | processing | succeeded | failed`；存在进行中任务时 `active_job` 返回 `{"id","status","stage","progress"}`，否则 `null`，列表页据此显示“分析中 42%”。列表**只返回 `quick_summary`**，不返回章节与卡片正文，避免首屏过重。

## 6. 知识库接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/knowledge-bases` | 知识库列表 |
| POST | `/knowledge-bases` | 创建 |
| GET | `/knowledge-bases/{kb_id}` | 详情与统计 |
| PATCH | `/knowledge-bases/{kb_id}` | 重命名/描述 |
| DELETE | `/knowledge-bases/{kb_id}` | 删除知识库，不默认删除视频 |
| GET | `/knowledge-bases/{kb_id}/videos` | 库内视频 |
| PUT | `/knowledge-bases/{kb_id}/videos/{video_id}` | 加入成员，幂等 |
| DELETE | `/knowledge-bases/{kb_id}/videos/{video_id}` | 移出成员 |
| GET | `/knowledge-bases/{kb_id}/concepts` | 概念列表与证据计数 |

加入时响应可返回 `already_member=true`，不重复创建。

第七轮 KB-1 已实现上表全部接口，并补充：

- `GET /knowledge-bases?video_id=`：只返回包含该视频的知识库，用于视频详情显示“已在某库中”；视频不属于当前用户返回 404。
- `GET /knowledge-bases` 响应为 `{data:{items:[...]}}`，按 `updated_at` 倒序。
- 列表项包含 `created_at`；`video_count`、`card_count` 只统计当前 owner 的已发布结果。
- `GET /knowledge-bases/{kb_id}` 返回：

```json
{
  "data": {
    "id": "uuid",
    "name": "计算机网络",
    "description": null,
    "video_count": 2,
    "card_count": 8,
    "created_at": "2026-12-08T10:00:00Z",
    "updated_at": "2026-12-08T10:00:00Z",
    "videos": [
      {
        "id": "uuid",
        "title": "TCP 拥塞控制",
        "video_key": "bilibili:BV...:1",
        "part_number": 1,
        "duration_seconds": 80.0,
        "segment_count": 8,
        "subtitle_status": "ready",
        "analysis_status": "succeeded",
        "active_job": null,
        "quick_summary": {"headline": "…", "bullets": [], "key_terms": []},
        "updated_at": "2026-12-08T10:00:00Z",
        "added_at": "2026-12-08T10:00:00Z"
      }
    ],
    "concepts": [{"name": "资源分配", "card_count": 2, "video_count": 2}]
  },
  "request_id": "req_..."
}
```

- `DELETE /knowledge-bases/{kb_id}` 响应 `{"detached_video_count": 2}`；只删除库与成员关系，不删除视频、字幕、分析或卡片。
- `POST /knowledge-bases/{kb_id}/videos` 首次加入返回 201，重复加入返回 200 且 `already_member=true`；`DELETE .../videos/{video_id}` 移除不存在的成员返回 404。
- 错误码：`KB_NAME_TAKEN`（同名，409）、`INVALID_KB_INPUT`（空名称，400）、`SCOPE_INVALID`（问答范围非法，400）。

## 7. 图谱与跨库接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/knowledge-bases/{kb_id}/graph` | 2D 图谱，支持查询、类型和游标 |
| GET | `/concepts/{concept_id}` | 概念、卡片、视频与证据 |
| POST | `/relations/{relation_id}/review` | 接受/拒绝库内 AI 关系 |
| POST | `/cross-kb/candidates` | 创建/刷新两库候选任务 |
| GET | `/cross-kb/links` | 按两库和状态查询候选 |
| GET | `/cross-kb/links/{link_id}` | 双侧证据与理由 |
| POST | `/cross-kb/links/{link_id}/review` | accepted/rejected/later |

### 7.1 图谱查询参数

- `q`：概念/视频搜索。
- `types`：默认 `video,concept`，选中后才展开 `card`。
- `status`：默认显示 active/accepted，按需要包含 proposed。
- `limit`：默认与上限由配置控制，P0 首屏最多 200 节点。
- `cursor`：分页游标。

第七轮 GRAPH-1 使用 `GET /knowledge-bases/{kb_id}/graph` 一次返回：

```json
{
  "data": {
    "nodes": [
      {"id": "video:uuid", "type": "video", "label": "TCP 拥塞控制", "video_id": "uuid", "card_count": 5, "evidence_count": 10, "evidence_card_ids": ["uuid"]},
      {"id": "concept:hash", "type": "concept", "label": "资源分配", "concept_key": "资源分配", "card_count": 2, "video_count": 2, "evidence_count": 3, "evidence_card_ids": ["uuid"]},
      {"id": "card:uuid", "type": "card", "label": "拥塞窗口 cwnd", "card_id": "uuid", "video_id": "uuid", "evidence_count": 1, "evidence_card_ids": ["uuid"]}
    ],
    "edges": [
      {"id": "det:video:uuid:concept:hash", "source": "video:uuid", "target": "concept:hash", "type": "MENTIONS", "origin": "deterministic", "status": "active", "evidence_card_ids": ["uuid"]},
      {"id": "uuid", "source": "concept:hash-a", "target": "concept:hash-b", "type": "RELATED_TO", "origin": "proposed", "status": "proposed", "evidence_card_ids": []}
    ],
    "truncated": false,
    "total_nodes": 3,
    "limit": 60
  },
  "request_id": "req_..."
}
```

- 查询参数：`types` 默认 `video,concept`，可选 `card`；`q` 过滤视频标题与概念名；`limit` 默认 60、上限 200。
- 默认不返回 `card` 节点；展开卡片后才返回 `card→video`（`EVIDENCED_BY`）与 `card→concept`（`MENTIONS`）实线边。
- `origin=proposed` 的概念间边使用虚线；没有证据时 `evidence_card_ids=[]`，UI 显示“待补充证据”。
- 节点超过 `limit` 时 `truncated=true`，只返回按 video → concept → card 排序后的前 `limit` 个节点；前端显示“仅展示前 N 个节点”。

### 7.2 审核请求

```json
{"status": "accepted", "review_note": "两边都在讨论缓冲区，但应用场景不同。"}
```

跨库接受只建立连接；响应不得返回“已合并概念”。

### 7.2.1 已实现的跨库接口（P0-XKB）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/cross-kb/candidates` | 请求体 `{"kb_a_id","kb_b_id"}`，生成/返回两库同名概念候选，201 |
| GET | `/cross-kb/links` | 参数 `kb_a_id`、`kb_b_id`（可无序）、`status`，返回 `{"items": [...]}` |
| GET | `/cross-kb/links/{link_id}` | 单条候选与双侧证据 |
| POST | `/cross-kb/links/{link_id}/review` | 请求体 `{"status","review_note"}`；状态仅 `accepted/rejected/later` |
| GET | `/cross-kb/graph` | 两库合并图谱，参数 `kb_a_id`、`kb_b_id`、`types`、`q`、`limit`；已接受候选以 `CROSS_KB` 边出现 |

- 只有规范化概念名完全相同且两侧都有真实字幕证据时才会产生候选（`match_method=normalized_name`），不做 LLM 猜测。
- `status` 非法返回 `400 REVIEW_STATUS_INVALID`；同一 ID 传给两个库返回 `400 SCOPE_INVALID`；缺一侧证据时接受返回 `400 CROSS_KB_EVIDENCE_INCOMPLETE`。
- 重新生成不会创建重复候选，也不会覆盖已有审核状态（尤其是 `rejected`）。`GET /cross-kb/links` 仍返回已拒绝候选（便于改判），前端默认折叠它们。
- `GET /cross-kb/graph` 只画出 `status=accepted` 的连接：待审核或已拒绝的候选不上图；概念仍是两侧各自的节点，不做合并。边 id 为 `cross_kb:{link_id}`，`type=CROSS_KB`，`origin=deterministic`，携带双侧卡片证据。

候选响应：

```json
{
  "data": {
    "id": "uuid",
    "status": "pending",
    "match_method": "normalized_name",
    "reason": "两个知识库都有同名概念「资源分配」：《计算机网络》1 张卡片，《操作系统》1 张卡片。接受只建立连接，不会合并概念。",
    "score": 1.0,
    "review_note": null,
    "created_at": "2026-12-08T13:14:38Z",
    "reviewed_at": null,
    "left": {"kb_id": "uuid", "kb_name": "计算机网络", "concept_key": "资源分配", "concept_name": "资源分配", "evidence": [{"segment_id": "uuid", "card_id": "uuid", "video_id": "uuid", "video_title": "TCP 拥塞控制", "part_key": "1", "original_url": "https://www.bilibili.com/video/BV...", "start_seconds": 40.0, "end_seconds": 50.0, "text": "..."}]},
    "right": {"kb_id": "uuid", "kb_name": "操作系统", "concept_name": "资源分配", "evidence": ["..."]}
  },
  "request_id": "req_..."
}
```

### 7.3 知识库导出

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/knowledge-bases/{kb_id}/export/markdown` | 下载 Markdown，`Content-Type: text/markdown; charset=utf-8` |
| GET | `/knowledge-bases/{kb_id}/export/json` | 下载 JSON，`Content-Type: application/json; charset=utf-8` |

两个接口都要求已登录且 `owner_id` 匹配（否则 404），响应带 `Content-Disposition: attachment; filename="<库名>.md|.json"`。

导出内容固定包含：知识库元信息；视频列表（标题、`video_key`、原始 URL、分 P、字幕来源）；**导学（快速总结 + 详细总览 + 章节含时间区间）**；概念聚合；可见卡片（类型、标题、解释、关键词、星标、逐条证据的时间与所属视频）；概念关系（类型、来源 `deterministic|proposed`、审核状态）；**跨库候选审核记录（对方库名、概念、状态、备注、审核时间）**。Markdown 中对应 `## 导学与章节` 与 `## 跨库候选审核记录` 两节。

- 不导出隐藏卡片（`status=hidden`）、密钥、Cookie、扩展令牌或内部路径。
- 证据时间直接取 `transcript_segments.start/end_seconds`，不重新估算。
- JSON 结构：

```json
{
  "exported_at": "2026-12-08T10:00:00Z",
  "knowledge_base": {"id": "uuid", "name": "计算机网络", "description": null},
  "videos": [{"id": "uuid", "title": "TCP 拥塞控制", "video_key": "bilibili:BV...:1", "part_number": 1, "original_url": "https://www.bilibili.com/video/BV...", "analysis_status": "succeeded", "segment_count": 12}],
  "concepts": [{"name": "拥塞控制", "card_count": 3, "video_count": 2}],
  "cards": [{"id": "uuid", "type": "concept", "title": "拥塞窗口 cwnd", "explanation": "...", "key_points": ["..."], "starred": false, "evidence": [{"start_seconds": 20.0, "end_seconds": 30.0, "text": "...", "video_title": "TCP 拥塞控制", "original_url": "https://..."}]}],
  "relations": [{"source_concept": "拥塞控制", "target_concept": "慢启动", "relation_type": "RELATED_TO", "origin": "proposed", "status": "proposed", "evidence_card_id": null}]
}
```

## 8. 问答接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/qa/threads` | 创建视频/单库/双库问答会话 |
| GET | `/qa/threads` | 历史会话 |
| GET | `/qa/threads/{thread_id}` | 会话、范围与消息 |
| POST | `/qa/threads/{thread_id}/messages` | 创建问答任务 |
| GET | `/qa/messages/{message_id}` | 单条回答、引用与状态 |

> 第七轮 KB-1 只实现 `POST /qa`（同步回答，不建异步 job）；`/qa/threads` 历史列表、会话详情与消息查询留后续轮次。`thread_id` 可选，传入时复用当前用户的既有会话并追加两条消息。

### 8.0 KB-1 的同步问答

`POST /qa`

```json
{
  "scope": {"type": "video", "ids": ["uuid"]},
  "question": "什么是拥塞窗口 cwnd？",
  "thread_id": null
}
```

`scope.type` 支持 `video`（一个视频）、`kb`（一个知识库）与 `kb_pair`（两个不同知识库）；范围为空、ID 数量不对、两个 ID 相同或不属于当前用户返回 `400 SCOPE_INVALID`。问题超过 500 字返回 `400 QUESTION_TOO_LONG`。

`kb_pair` 会分别检索两个库的成员视频，合并成一个证据包；每条引用带 `kb_id`（首个所属库，兼容旧字段）与 `kb_ids`（该视频在本次范围内所属的全部库）。同一视频同时在两库时 `kb_ids` 有两项，前端会显示两个库徽标。会话重建时 `thread_id` 的 `scope_type` 与 `scope_ids` 必须与请求完全一致（含顺序），否则 `400 SCOPE_INVALID`。

真实模型通道会在响应后（无论成功或失败）写一条 `llm_calls` 审计行（`qa_thread_id` 指向本次会话，`purpose=qa`，含 `prompt_hash`、`prompt_version=qa-v1`、`raw_response`（多轮以 `---` 分隔拼接）、`parse_attempts`、两轮累加的 token 用量、耗时，失败时 `params_json.error_code` 记录错误码）；`LLM_PROVIDER=fake` 不写审计。审计行不通过 API 暴露。

成功响应：

```json
{
  "data": {
    "thread_id": "uuid",
    "answer": "拥塞窗口 cwnd 是……[1]",
    "citations": [
      {
        "index": 1,
        "segment_id": "uuid",
        "video_id": "uuid",
        "kb_id": "uuid",
        "kb_ids": ["uuid"],
        "video_title": "TCP 拥塞控制",
        "part_key": "1",
        "start_seconds": 20.0,
        "end_seconds": 30.0,
        "text": "TCP 在发送端维护拥塞窗口 cwnd……"
      }
    ],
    "evidence_count": 13,
    "refused": false,
    "suggested_topics": []
  },
  "request_id": "req_..."
}
```

证据不足时仍返回 `200`：`refused=true`，`answer` 固定为“已检索到的资料不足以回答这个问题”，并附带当前范围出现频次最高的 5 个概念；`citations=[]`。资料外问题由服务端的词项相关性闸门直接拒答，不调用模型。

引用校验：模型只返回证据序号（可附带 `segment_id`/时间用于核验）；服务端按序号映射证据包，并重新查询 `segment_id` 是否存在、是否属于声明范围的视频、`start/end` 是否等于数据库片段真实值、`kb_id` 是否匹配。任一条不通过即丢弃；有效引用为 0 时整条回答降级为拒答。真实模型的 `qa_messages.model` 记录模型名；本轮没有 `llm_calls.job_id` 可挂载，因此未把 QA 原始响应写入 `llm_calls`，审计缺口记录在 ADR-019。

### 8.1 创建会话

```json
{
  "scope_type": "two_kbs",
  "kb_ids": ["uuid-a", "uuid-b"],
  "title": "操作系统与网络中的缓存"
}
```

`scope_type=video` 时使用 `video_id`；one_kb 必须一个 `kb_id`，two_kbs 必须两个不同 ID。

### 8.2 提问

```json
{
  "content": "两个知识库中的缓存概念有什么联系和区别？",
  "client_request_id": "uuid"
}
```

响应 `202`：`job_id + message_id + status=queued`。

### 8.3 回答引用

```json
{
  "data": {
    "message_id": "uuid",
    "status": "succeeded",
    "answer": "...",
    "scope": {"type": "two_kbs", "kb_ids": ["uuid-a", "uuid-b"]},
    "citations": [
      {
        "index": 1,
        "kb_id": "uuid-a",
        "video_id": "uuid",
        "video_title": "...",
        "part_number": 2,
        "segment_id": "uuid",
        "start_seconds": 12.4,
        "end_seconds": 15.8,
        "quoted_text": "..."
      }
    ],
    "warnings": []
  },
  "request_id": "req_..."
}
```

无证据时 `answer` 使用明确说明，`citations=[]`，`warnings` 包含 `INSUFFICIENT_EVIDENCE`，不得用通用知识填充后仍称“视频回答”。

## 9. 导出、健康与设置

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/exports` | 创建视频或知识库导出任务 |
| GET | `/exports/{export_id}` | 导出状态 |
| GET | `/exports/{export_id}/download` | 授权后下载 |
| GET | `/health` | 服务存活，不泄露配置 |
| GET | `/settings/capabilities` | Worker、模型、Embedding、字幕适配状态 |
| GET | `/audit-logs` | 当前用户处理与审核记录 |

创建导出：

```json
{"scope_type": "knowledge_base", "scope_id": "uuid", "formats": ["markdown", "json"]}
```

下载使用短效授权或当前认证；不包含服务器绝对路径。

## 10. 扩展与 Web 的能力差异

- `seek` 不在服务端执行；扩展 Content Script 本地完成。
- 服务端只提供 `video_key`、原始 URL、目标秒数与证据。
- Web 手机端不调用扩展专用接口，除非功能本身与配对/管理相关。
- 当前视频问答可由扩展创建，但结果必须能从 Web 重新读取。
- 扩展 API 与 Web API 共用 Service，不允许两套不同的视频身份逻辑。

## 11. 标准错误码

| 错误码 | 含义 |
|---|---|
| `AUTH_REQUIRED` | 未认证 |
| `TOKEN_REVOKED` | 扩展令牌已撤销 |
| `PAIRING_CODE_INVALID` | 配对码无效、过期或已使用 |
| `PLATFORM_NOT_SUPPORTED` | 平台未支持 |
| `VIDEO_IDENTITY_INCOMPLETE` | 视频/分 P 身份不足 |
| `VIDEO_CONTEXT_MISMATCH` | 当前页面与目标视频不一致 |
| `SUBTITLE_NOT_FOUND` | 无可用字幕 |
| `SUBTITLE_INVALID` | 字幕格式或时间轴不可用 |
| `SUBTITLE_QUALITY_BLOCKED` | 质量不足，不允许分析 |
| `JOB_DUPLICATE_CONFLICT` | 同幂等键不同请求 |
| `JOB_NOT_RETRYABLE` | 当前任务不可重试 |
| `MODEL_UNAVAILABLE` | 模型配置或服务不可用 |
| `MODEL_OUTPUT_INVALID` | 结构化输出失败 |
| `EVIDENCE_VALIDATION_FAILED` | 引用未知、越界或时间非法 |
| `INSUFFICIENT_EVIDENCE` | 无法根据当前资料回答 |
| `KB_MEMBERSHIP_REQUIRED` | 视频不在目标知识库 |
| `CROSS_KB_SAME_KB` | 跨库候选两侧是同一库 |
| `RESOURCE_GONE` | 原视频/知识库已删除 |
| `RATE_LIMITED` | 请求过频 |

## 12. 分页、限流与版本

- 默认页大小 20，最大 100；字幕和图谱使用专门上限。
- 登录、配对、分析、问答和导出分别限流；限制不泄露其他用户信息。
- 客户端必须处理 `request_id`，便于联调与审计。
- P0 只提供 `/api/v1`；不兼容变更升级主版本，不静默改字段含义。
- OpenAPI diff 进入 CI；共享 TS 类型不得手改到与服务端不一致。

## 13. API 验收清单

1. 扩展与 Web 对同一视频获得相同 ID 和分析版本。
2. 所有受保护接口都有认证与 owner/scope 测试。
3. 分析、问答、导出均支持刷新后恢复状态。
4. 同幂等键重复请求不重复扣费或创建卡片。
5. 字幕、图证据与问答引用不能跨视频/跨范围。
6. 所有错误响应包含稳定错误码和可执行下一步。
7. 手机 Web 不依赖任何扩展专用能力完成查看与问答。
8. OpenAPI、共享 TS 类型和本文核心字段一致。
