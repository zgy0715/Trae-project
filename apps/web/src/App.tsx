import { useCallback, useEffect, useState } from "react";

import { CONTRACT_VERSION } from "@knowflow/contracts";

interface HealthData {
  status: string;
  service: string;
  version: string;
  phase: string;
  database: string;
}

interface HealthEnvelope {
  data: HealthData;
  request_id: string;
}

type HealthState =
  | { phase: "loading" }
  | { phase: "ok"; data: HealthData; requestId: string }
  | { phase: "error"; message: string };

const BUILT_ITEMS = [
  {
    title: "apps/extension",
    detail:
      "WXT + React + TypeScript + MV3；B 站 BV/分 P/SPA 身份已真实验证；本阶段增加本地 SRT/VTT 解析与 HTML5 seek 自动化验证",
  },
  {
    title: "apps/web",
    detail: "React + TypeScript + Vite；本页只验证 Web 启动与 API 连通，业务页面尚未实现",
  },
  {
    title: "server",
    detail: "FastAPI + SQLAlchemy + SQLite；只有健康检查，业务表与 API 尚未实现",
  },
  {
    title: "packages/contracts",
    detail: "共享视频身份类型、video_key 生成与扩展消息契约",
  },
];

const NEXT_ITEMS = [
  "登录、扩展配对与视频/字幕 API",
  "服务端字幕落库、异步分析任务与 Worker",
  "AI 导学、章节、卡片与证据校验",
  "知识库、2D 图谱、引用问答与手机 Web",
];

export function App() {
  const [health, setHealth] = useState<HealthState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setHealth({ phase: "loading" });

    fetch("/api/v1/health", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return (await response.json()) as HealthEnvelope;
      })
      .then((body) => {
        setHealth({ phase: "ok", data: body.data, requestId: body.request_id });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setHealth({
          phase: "error",
          message: error instanceof Error ? error.message : "未知网络错误",
        });
      });

    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return (
    <div className="page">
      <header className="hero">
        <p className="eyebrow">TRAE AI 创造力大赛 · 学习科研赛道</p>
        <h1>KnowFlow</h1>
        <p className="tagline">
          把正在看的课程视频，变成能跳回证据、能持续关联的学习知识库。
        </p>
        <p className="phase-note">
          阶段 2：字幕证据与播放器 seek 验证。字幕与 seek 仅用于本地技术验证，业务功能尚未实现。
        </p>
      </header>

      <main className="grid">
        <section className="card" aria-labelledby="api-status-title">
          <div className="card-head">
            <h2 id="api-status-title">后端连通</h2>
            {health.phase === "ok" ? (
              <span className="badge badge-ok">已连接</span>
            ) : health.phase === "loading" ? (
              <span className="badge badge-pending">检测中</span>
            ) : (
              <span className="badge badge-error">未连接</span>
            )}
          </div>

          {health.phase === "loading" && <p className="muted">正在请求 /api/v1/health…</p>}

          {health.phase === "error" && (
            <div className="error-box">
              <p>无法访问 FastAPI：{health.message}</p>
              <p className="muted">
                请先运行后端启动命令；页面不会把连接失败显示成成功。
              </p>
              <button type="button" onClick={retry}>
                重试
              </button>
            </div>
          )}

          {health.phase === "ok" && (
            <>
              <dl className="kv">
                <div>
                  <dt>服务</dt>
                  <dd>{health.data.service}</dd>
                </div>
                <div>
                  <dt>版本</dt>
                  <dd>{health.data.version}</dd>
                </div>
                <div>
                  <dt>后端阶段</dt>
                  <dd>{health.data.phase}</dd>
                </div>
                <div>
                  <dt>数据库</dt>
                  <dd>
                    {health.data.database === "ok"
                      ? "SQLite 查询正常"
                      : health.data.database}
                  </dd>
                </div>
                <div>
                  <dt>request_id</dt>
                  <dd className="mono">{health.requestId}</dd>
                </div>
              </dl>
              <button type="button" className="secondary" onClick={retry}>
                重新检查
              </button>
            </>
          )}
        </section>

        <section className="card" aria-labelledby="built-title">
          <h2 id="built-title">本轮已建立</h2>
          <ul className="item-list">
            {BUILT_ITEMS.map((item) => (
              <li key={item.title}>
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card" aria-labelledby="next-title">
          <h2 id="next-title">尚未实现</h2>
          <ul className="plain-list">
            {NEXT_ITEMS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="muted">
            共享契约版本：<span className="mono">{CONTRACT_VERSION}</span>
          </p>
        </section>
      </main>

      <footer className="footer">
        <span>
          BV、分 P 与 SPA 身份已通过真实 B 站样本验证；CID 获取尚未实现。当前字幕与 seek
          能力仅用于本地技术验证，不会自动提交分析。
        </span>
        <span>页面可见字幕、账号、AI 分析与知识库业务仍未实现。</span>
      </footer>
    </div>
  );
}
