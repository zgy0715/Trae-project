# 第三方依赖与开源许可声明

- 版本对应提交：随 Tags 与 `uv.lock`、`pnpm-lock.yaml` 同步；本表记录**直接依赖**。
- 更新方式：改动依赖时同步修改本文件；间接依赖以两个锁文件为准。
- 本文不替代各项目自身的 LICENSE 文本；分发时须随附对应许可证全文。

## 1. 运行时直接依赖（前端）

| 名称 | 实际版本 | 官方仓库 | 用途 | 关系 | LICENSE | 是否修改 |
|---|---|---|---|---|---|---|
| react | 19.3.1 | https://github.com/facebook/react | Web 与扩展面板 UI | 直接 | MIT | 否 |
| react-dom | 19.3.1 | https://github.com/facebook/react | Web 与扩展渲染 | 直接 | MIT | 否 |
| wxt | 0.21.5 | https://github.com/wxt-dev/wxt | MV3 扩展构建框架 | 直接 | MIT | 否 |
| @wxt-dev/module-react | 1.2.2 | https://github.com/wxt-dev/wxt | WXT 的 React 集成 | 直接 | MIT | 否 |
| vite | 7.3.8 | https://github.com/vitejs/vite | Web 开发服务器与构建 | 直接 | MIT | 否 |

## 2. 开发与测试依赖（前端）

| 名称 | 实际版本 | 官方仓库 | 用途 | LICENSE | 是否修改 |
|---|---|---|---|---|---|
| typescript | 5.9.3 | https://github.com/microsoft/TypeScript | 类型检查 | Apache-2.0 | 否 |
| vitest | 3.2.7 | https://github.com/vitest-dev/vitest | 单元测试 | MIT | 否 |
| @vitejs/plugin-react | 5.2.0 | https://github.com/vitejs/vite-plugin-react | React 编译 | MIT | 否 |

## 3. 运行时直接依赖（服务端）

| 名称 | 实际版本 | 官方仓库 | 用途 | LICENSE | 是否修改 |
|---|---|---|---|---|---|
| fastapi | 0.165.2 | https://github.com/fastapi/fastapi | HTTP API 框架 | MIT | 否 |
| starlette | 1.10.0 | https://github.com/encode/starlette | ASGI 基础（FastAPI 依赖） | BSD-3-Clause | 否 |
| uvicorn | 0.55.0 | https://github.com/encode/uvicorn | ASGI 服务器 | BSD-3-Clause | 否 |
| sqlalchemy | 2.1.10 | https://github.com/sqlalchemy/sqlalchemy | ORM 与 SQLite 访问 | MIT | 否 |
| alembic | 1.20.1 | https://github.com/sqlalchemy/alembic | 数据库迁移 | MIT | 否 |
| pydantic | 2.14.4 | https://github.com/pydantic/pydantic | 请求/响应校验 | MIT | 否 |
| pydantic-settings | 2.16.4 | https://github.com/pydantic/pydantic-settings | 环境配置 | MIT | 否 |
| argon2-cffi | 25.1.0 | https://github.com/hynek/argon2-cffi | 密码哈希（Argon2id） | MIT | 否 |
| httpx | 0.29.0 | https://github.com/encode/httpx | 模型 Provider HTTP 客户端与测试 | BSD-3-Clause | 否 |

## 4. 开发与测试依赖（服务端）

| 名称 | 实际版本 | 官方仓库 | 用途 | LICENSE | 是否修改 |
|---|---|---|---|---|---|
| pytest | 8.4.2 | https://github.com/pytest-dev/pytest | 后端自动化测试 | MIT | 否 |

## 5. 模型服务

| 服务 | 用途 | 说明 |
|---|---|---|
| DeepSeek（OpenAI 兼容接口，`deepseek-chat`） | 生成快速总结、章节与知识卡片；证据问答 | 仅在服务端调用；密钥只存 `server/.env`，不进扩展、不进仓库。其服务条款与数据处理方式以官方文档为准，本项目不转售、不再分发模型输出以外的模型资产。 |

## 6. 素材与测试夹具

- `docs/fixtures/` 下 SRT/VTT 与问答评测集均为自建内容，不含第三方版权素材或账号数据。
- 仓库内不包含 B 站视频文件、音频或截图中的第三方受版权保护画面以外的个人数据。
- 项目未引入外部字体、图标库或背景音乐；界面图标为自绘 SVG。

## 7. 本项目自身

- 仓库当前为比赛提交用途，`package.json` 均标注 `private: true`，**未声明对外开源许可证**。
- 若后续开源，需另行补充根目录 `LICENSE` 并在本文登记。

## 8. 已知缺口

- 未逐一登记间接依赖（由 `pnpm-lock.yaml` / `uv.lock` 覆盖），提交包分发时须随附锁文件。
- 未做 Node/Python 全部依赖的许可证扫描工具复核；本表为直接依赖的人工核对结果。