# 验收记录（2026-12-15，提交前收口）

- 提交：`93a32dc fix: 提交前收紧插件路径、注册默认与模型地址安全`（覆盖 `b5758e1` 之后的提交前修复）
- 范围：桌面 Web、FastAPI/Worker、MV3 扩展、交付包与提交材料
- 结论：技术侧可提交；真机、读屏、3–5 位用户试用仍为待验项

## 1. 自动化门禁

| 命令 | 结果 |
|---|---|
| `uv run --frozen --project server pytest -q` | 285 passed，1 条 Starlette httpx 弃用警告 |
| `pnpm test` | Web 40 + 扩展 141 passed |
| `pnpm typecheck` | contracts / web / extension 全通过 |
| `pnpm build` | Web/扩展构建成功；扩展 manifest 同时包含 `/video/*` 与 `/zh-Hans/video/*` |
| 交付包校验 | `data/releases/93a32dcbe46a`；commit=93a32dc；3 个 ZIP 的 SHA-256 与 manifest 一致；无 `.env`、数据库、`.model_key`、node_modules |

本轮构建校验值（最终提交后重新打包，以最终 `manifest.json` 为准）：

- `knowflow-source.zip`：`78f3490c5839efdddf4f5c4162f2b36f5c211ec192df6d5756db2aab46e7178a`
- `knowflow-web.zip`：`e78d718395aa553148ecfc79a335a7a80730b28a5766774e5da4eb0c16e90034`
- `knowflow-extension-mv3.zip`：`c2b48f6e8056e64452739e4465f2e2546558353928416c88b416ed1b4fe66722`

## 2. 真实浏览器（Edge 158）

- 面板识别 BV/分 P、读取字幕、要点证据、时间轴 seek：2026-12-14 已验；2026-12-15 复测点击 01:36 → 播放器 01:37（差 1 秒），面板问答引用可回跳。
- 合集切换 P2 后面板改判并提示“已存结果只覆盖到 04:25，当前视频约 20:18，请重新读取”。
- ACC-01 面板缺失未复现：Edge 站点访问允许 `bilibili.com` 时面板正常出现。
- `/zh-Hans/video/BV...` 实测 302 到 `/video/BV.../`；扩展仍增加该匹配与路径解析作为兜底。
- 未覆盖：Chrome 扩展真机加载、慢网/断网、5 单 P/3 分 P 全矩阵。

## 3. 移动端与主题

- 390 对话页：`390/390`，抽屉可开；ACC-07 修复后介绍页主题控件为下拉，`390/390`。
- 700/1440 主题 chip 单行；控制台 768/900/1024 顶栏无横向溢出。
- 未独立复核：390 宽知识库、对话、搜索弹层、三主题全页；Tab 焦点可见性；真机；读屏。

## 4. 缺陷状态

| 编号 | 状态 |
|---|---|
| ACC-02 森林滚动顶栏对比度 | 已修，品牌对比度 1.05→16.66 |
| ACC-04 服务状态缺 Worker | 已修，显示在线与最后心跳 |
| ACC-05 重复 BV 无提示 | 已修，预览提示已有、不重复创建，仍可加入知识库 |
| ACC-07 390 主题 chip 竖排 | 已修，640px 以下改下拉 |
| ACC-03 / ACC-06 | 按既有书面口径更新验收标准，不改产品行为 |
| D-01 插件路径 | 已加 `/zh-Hans/video/*` 匹配与解析；实测该路径会重定向到 `/video/` |
| D-02 注册默认开放 | 默认关闭，需 `ALLOW_REGISTRATION=true`；`.env.example` 已补 |
| D-03 自定义模型地址 SSRF | 拒绝回环/内网/链路本地/保留地址/尾点/IPv6 私网；Ollama 仅允许回环 |
| D-04/05/06 材料口径 | README 279、Chrome 表述、manifest 保守值说明已校正 |
| D-07 环境示例 | 已补注册三项 |
| D-09～D-13 | 记录为可提交后修：备份流程、登录限流、用户名大小写、并发注册 409、限流字典清理 |

## 5. 提交前检查

1. `git status --short --branch` 干净，HEAD 为最终提交。
2. `pytest` / `pnpm test` / `pnpm typecheck` / `pnpm build` 全过。
3. `data/releases/<commit>` 的 manifest commit 与 HEAD 一致，SHA-256 全部匹配。
4. ZIP 扫描无密钥、数据库、`.env`、`.model_key`。
5. README 与 docs 01–04 的测试数字、浏览器口径、未测项一致。

## 6. 演示数据说明

- 本轮未新增/删除演示视频与知识库；面板问答在 demo 名下新增会话「王道单科书一共几本？」（2 条消息），如不需要可在 Web 删除。
- 演示库模型配置已恢复服务端默认；主题停在森林。
