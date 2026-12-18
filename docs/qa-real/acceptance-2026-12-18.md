# 验收记录（2026-12-18，全面检测整改）

- 依据：2026-12-17 外部只读全面检测报告（未入仓）
- 范围：后端认证/响应头/测试、Web 启动脚本、扩展后台消息、CI
- 结论：P2-1/P2-2/P2-3/P2-4/P3-1 已修并实测；P1-1 HTTPS 仍待服务器配域名与证书

## 1. 已修项

| 编号 | 修复 | 测试 |
|---|---|---|
| P2-1 登录无限流 | 新增 `LOGIN_MAX_ATTEMPTS=10`、`LOGIN_WINDOW_MINUTES=10`；按来源 IP 与账号双重计数失败，成功登录清除；超限返回 429 `LOGIN_RATE_LIMITED` | `test_auth.py` 新增 2 条：限流触发、成功登录清零 |
| P2-2 缺安全响应头 | 统一注入 CSP（`script-src 'self'`）、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy`；HTTPS 或 Secure Cookie 时加 HSTS；主题初始化脚本从 HTML 内联移到 `apps/web/public/theme-init.js` | 新增 `test_security_headers.py` 3 条：响应头、HSTS 条件、SPA 首页不含内联脚本 |
| P2-3 无 CI | 新增 `.github/workflows/ci.yml`：push main / PR 触发，执行 `pnpm install --frozen-lockfile`、`uv sync --frozen --project server --extra dev`、`pytest -m "not slow"`、`pnpm typecheck`、`pnpm test`、`pnpm build` | `uv sync --frozen ... --dry-run` 本地验证通过 |
| P2-4 pytest 慢 | 真实 Worker 子进程用例标 `@pytest.mark.slow`（`pyproject.toml` 注册 marker）；测试夹具把 Argon2 成本降到 `time_cost=1 / memory_cost=1024`（生产默认不变） | 快速集 289 passed / 98.7s（原全量 285 passed / 约 274s）；慢集 1 passed（约 20s） |
| P3-1 扩展 sender 未校验 | `background.ts` `onMessage` 只接受 `sender.id === browser.runtime.id`，其余消息忽略 | `background-auth.test.ts` 新增 1 条外部消息被忽略；扩展 149 passed |

## 2. 实测命令

| 命令 | 结果 |
|---|---|
| `uv run --no-sync --project server pytest server/tests -m "not slow"` | 289 passed，98.7s |
| `uv run --no-sync --project server pytest server/tests -m slow` | 1 passed（真实 Worker 子进程恢复） |
| `pnpm test` | Web 40 passed + 扩展 16 文件 / 149 passed |
| `pnpm typecheck` | contracts / extension / web 全通过 |
| `pnpm build` | Web 构建成功（index 440.02 kB，HomePage 443.82 kB）；扩展构建成功（background 7.67 kB，content 319.16 kB） |

## 3. 未关闭项

- **P1-1 HTTPS 未做**：当前线上仍是 `http://8.148.235.160`，扩展默认 API 仍为 `http://8.148.235.160/api/v1`、`SESSION_COOKIE_SECURE` 仍为 false。需要服务器域名 + 证书（如 `8-148-235-160.sslip.io` + Let's Encrypt）后同步改线上 `.env`、扩展默认地址与 `host_permissions`、重新打包发布。
- P3-2 vitest dev 链 CVE：升级 `vitest` 属于依赖变更，待用户确认。
- P3-3 echarts 进主包、P3-5 大文件拆分、P3-6 `type: ignore` 清理、P3-7 默认 API 可配置、P3-8 归档策略：按报告建议留到交付后。
- 复核说明：根 `pnpm test` 实际已同时运行 Web（40）与扩展（149）测试，报告 P3-4 前半不成立；Web 组件/DOM 测试仍薄弱。
