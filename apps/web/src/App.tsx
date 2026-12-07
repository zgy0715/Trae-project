import { useCallback, useEffect, useState, type FormEvent } from "react";

import { CONTRACT_VERSION } from "@knowflow/contracts";

import {
  ApiRequestError,
  createPairingCode,
  fetchMe,
  listExtensionTokens,
  login,
  logout,
  revokeExtensionToken,
  type ExtensionTokenInfo,
  type PairingCode,
  type WebUser,
} from "./api";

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

type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: WebUser };

const BUILT_ITEMS = [
  {
    title: "apps/extension",
    detail:
      "WXT + React + TypeScript + MV3；B 站身份、本地 SRT/VTT 解析、HTML5 seek；本阶段增加配对与显式上传字幕",
  },
  {
    title: "apps/web",
    detail: "React + TypeScript + Vite；登录、配对码、令牌撤销与后端连通的最小页面",
  },
  {
    title: "server",
    detail:
      "FastAPI + SQLAlchemy + SQLite + Alembic；账号/会话、扩展配对、视频与字幕事实层",
  },
  {
    title: "packages/contracts",
    detail: "共享视频身份类型、video_key 生成与扩展消息契约",
  },
];

const NEXT_ITEMS = [
  "AI 导学、章节、卡片与证据校验",
  "知识库、2D 图谱、引用问答",
  "手机 Web、导出与审计",
  "Worker 异步任务与失败恢复",
];

function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    return `${error.code}：${error.message}`;
  }
  return error instanceof Error ? error.message : "未知错误";
}

function formatIso(value: string | null): string {
  if (!value) {
    return "—";
  }
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

export function App() {
  const [health, setHealth] = useState<HealthState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [tokens, setTokens] = useState<ExtensionTokenInfo[]>([]);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);
  const [extensionError, setExtensionError] = useState<string | null>(null);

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

  useEffect(() => {
    fetchMe()
      .then((data) => {
        if (data?.user) {
          setAuth({ status: "authenticated", user: data.user });
        } else {
          setAuth({ status: "anonymous" });
        }
      })
      .catch((error: unknown) => {
        if (error instanceof ApiRequestError && error.status === 401) {
          setAuth({ status: "anonymous" });
          return;
        }
        setAuth({ status: "anonymous" });
        setAuthError(errorMessage(error));
      });
  }, []);

  const refreshTokens = useCallback(async () => {
    try {
      const data = await listExtensionTokens();
      setTokens(data ?? []);
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 401) {
        setAuth({ status: "anonymous" });
        return;
      }
      setExtensionError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    if (auth.status === "authenticated") {
      void refreshTokens();
    } else {
      setTokens([]);
    }
  }, [auth.status, refreshTokens]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await login(username, password);
      if (data?.user) {
        setAuth({ status: "authenticated", user: data.user });
        setPassword("");
      }
    } catch (error) {
      setAuthError(errorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await logout();
      setAuth({ status: "anonymous" });
      setPairing(null);
      setTokens([]);
    } catch (error) {
      setAuthError(errorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreatePairingCode = async () => {
    setPairingBusy(true);
    setExtensionError(null);
    try {
      const data = await createPairingCode();
      if (data) {
        setPairing(data);
      }
    } catch (error) {
      setExtensionError(errorMessage(error));
    } finally {
      setPairingBusy(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    setRevokingTokenId(tokenId);
    setExtensionError(null);
    try {
      await revokeExtensionToken(tokenId);
      await refreshTokens();
    } catch (error) {
      setExtensionError(errorMessage(error));
    } finally {
      setRevokingTokenId(null);
    }
  };

  return (
    <div className="page">
      <header className="hero">
        <p className="eyebrow">TRAE AI 创造力大赛 · 学习科研赛道</p>
        <h1>KnowFlow</h1>
        <p className="tagline">
          把正在看的课程视频，变成能跳回证据、能持续关联的学习知识库。
        </p>
        <p className="phase-note">
          阶段 2：账号、扩展配对与视频/字幕事实层。AI 与知识库业务尚未实现。
        </p>
      </header>

      <main className="grid">
        <section className="card" aria-labelledby="account-title">
          <div className="card-head">
            <h2 id="account-title">账号</h2>
            <span className="badge badge-pending">
              {auth.status === "authenticated" ? "已登录" : auth.status === "loading" ? "检查中" : "未登录"}
            </span>
          </div>

          {auth.status === "loading" && <p className="muted">正在检查会话…</p>}

          {auth.status === "anonymous" && (
            <form className="stack" onSubmit={handleLogin}>
              <label className="field">
                <span>用户名</span>
                <input
                  value={username}
                  onChange={(event) => setUsername(event.currentTarget.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <label className="field">
                <span>密码</span>
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.currentTarget.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
              <button type="submit" disabled={authBusy}>
                {authBusy ? "登录中…" : "登录"}
              </button>
              <p className="muted">
                账号只能由服务端本地创建，不提供公开注册。
              </p>
            </form>
          )}

          {auth.status === "authenticated" && (
            <div className="stack">
              <p className="muted">
                当前账号：<strong>{auth.user.username}</strong>
              </p>
              <button type="button" className="secondary" onClick={handleLogout} disabled={authBusy}>
                退出登录
              </button>
            </div>
          )}

          {authError && <p className="error-text">{authError}</p>}
        </section>

        <section className="card" aria-labelledby="pairing-title">
          <div className="card-head">
            <h2 id="pairing-title">扩展配对</h2>
            <span className="badge badge-pending">一次性</span>
          </div>

          {auth.status !== "authenticated" ? (
            <p className="muted">登录后可生成一次性配对码，供浏览器扩展换取令牌。</p>
          ) : (
            <div className="stack">
              <button type="button" onClick={handleCreatePairingCode} disabled={pairingBusy}>
                {pairingBusy ? "处理中…" : "生成配对码"}
              </button>
              {pairing && (
                <div className="code-box">
                  <span className="code">{pairing.code}</span>
                  <span className="muted">有效期至 {formatIso(pairing.expires_at)}</span>
                </div>
              )}
              <p className="muted">
                扩展 API 地址：<span className="mono">http://127.0.0.1:8000/api/v1</span>
              </p>
              <div className="token-list">
                {tokens.map((token) => (
                  <div key={token.token_id} className="token-row">
                    <div>
                      <strong>{token.client_name}</strong>
                      <span className="muted">
                        {token.revoked_at ? "已撤销" : "有效"} · 最近使用 {formatIso(token.last_used_at)}
                      </span>
                    </div>
                    {!token.revoked_at && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => handleRevokeToken(token.token_id)}
                        disabled={revokingTokenId === token.token_id}
                      >
                        {revokingTokenId === token.token_id ? "撤销中…" : "撤销"}
                      </button>
                    )}
                  </div>
                ))}
                {tokens.length === 0 && <p className="muted">尚无扩展令牌。</p>}
              </div>
              {extensionError && <p className="error-text">{extensionError}</p>}
            </div>
          )}
        </section>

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
              <p className="muted">请先运行后端启动命令；页面不会把连接失败显示成成功。</p>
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
                  <dd>{health.data.database === "ok" ? "SQLite 查询正常" : health.data.database}</dd>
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
          BV、分 P 与 SPA 身份、SRT/VTT 本地解析和 HTML5 seek 已完成真实验收；账号、配对、视频与字幕
          API 已接入。AI 分析、知识库、图谱、问答和手机 Web 尚未实现。
        </span>
        <span>页面可见字幕、CID 获取和音频转写仍未实现。</span>
      </footer>
    </div>
  );
}
