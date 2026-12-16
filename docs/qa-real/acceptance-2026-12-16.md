# 验收记录（2026-12-16，扩展公网连接与解析轮询修复）

- 提交：`6fd9d07 fix: 扩展默认 API 指向公网并放行部署域名`、`c08b307 fix: 解析进度轮询容忍瞬时失败并自动重试`
- 范围：MV3 扩展默认 API 与 host 权限、分析进度轮询、真实 Edge 复测
- 结论：扩展默认连接公网部署不再依赖服务器 `EXTENSION_ORIGINS` 中的解压路径 ID；解析进度轮询容忍瞬时失败；新构建在真实 Edge 完整解析流程通过

## 1. 问题与修复

| 项 | 内容 |
|---|---|
| 扩展连接 | 解压加载的扩展 ID 由路径派生，评审机器上的新 ID 不在服务器 `EXTENSION_ORIGINS`，只靠 CORS 会 `Failed to fetch`。按决策 46：面板默认 API 改为 `http://8.148.235.160/api/v1`，`host_permissions` 仅新增 `http://8.148.235.160/*`，不加 `<all_urls>`、不放开任意扩展来源 |
| 解析停在 85% | 旧 `AnalysisPanel.pollJob` 把单次 `GET_JOB` 失败/异常当作终态并停止轮询，任务仍在执行时面板停在上一次进度（cards 阶段 85%）。抽出 `apps/extension/lib/analysis-poller.ts`：单次失败继续轮询，连续 4 次失败才报错；任务成功后读取结果失败重试 4 次；120 次 × 1.5s 超时；页面身份变化返回 stale 不回填 |

## 2. 自动化门禁（本轮实跑）

| 命令 | 结果 |
|---|---|
| `pnpm --filter @knowflow/extension test` | 16 文件、148 passed（含新增 `analysis-poller.test.ts` 7 条） |
| `pnpm --filter @knowflow/extension typecheck` | 通过 |
| `pnpm --filter @knowflow/extension build` | 成功；`manifest.json` 733 B、`background.js` 7.65 kB、`content.js` 319.16 kB、`subtitle-bridge.js` 10.97 kB |

本轮未改后端与 Web 代码，未重跑后端与 Web 测试。

## 3. 真实浏览器（Edge 158）

- 重新加载 KnowFlow（ID `gfoljookdpabgjajgahknggpbeabifia`）后，扩展详情页站点访问权限包含 `http://8.148.235.160/*`。
- 服务器 `EXTENSION_ORIGINS` 去掉 `gfolj…` 后预检返回 400，面板仍能读取已存结果（说明走 `host_permissions` 直连，不依赖 CORS 白名单）；验证后已把两个 ID 恢复。
- 结果回跳：点击 00:03 时间戳，播放器从 04:12 跳到 00:06。
- 新构建（`c08b307`）真机完整流程：刷新后对未分析视频 BV1cACizFE2r（《于是他们把资本压榨说成你脱不下长衫》）点击「读取并整理」→ 进度「章节 60%」→ 自动切到「要点」结果（卡片含 00:06、00:08 时间戳引用），未停住、无需手动刷新。
- 已存结果视频（出租屋 10 块活一个月教程）在合集内切换后，面板直接恢复要点，未回归。

## 4. 未覆盖 / 说明

- 85% 的原始瞬时网络故障未人为复现；异常路径由 `analysis-poller.test.ts` 的单测覆盖，真机验证的是正常完整流程。
- Chrome 真机本轮未复测。
- 真机验证在已配对账号下为 BV1cACizFE2r 新增一份解析结果；如不需要可在 Web 删除。
