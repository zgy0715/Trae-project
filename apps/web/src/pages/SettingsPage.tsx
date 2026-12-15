import { useEffect, useRef, useState } from "react";

import { CONTRACT_VERSION } from "@knowflow/contracts";

import {
  ApiRequestError,
  createPairingCode,
  fetchHealth,
  getCardEvidence,
  listExtensionTokens,
  listHiddenCards,
  patchCard,
  revokeExtensionToken,
  type ExtensionTokenInfo,
  type HealthSnapshot,
  type PairingCode,
  type WebUser,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { ModelSettings } from "../components/ModelSettings";
import { SkeletonBlock } from "../components/Skeleton";
import { errorMessage, formatDateTime } from "../lib/format";
import { Link } from "../router";
import {
  forgetHiddenCard,
  loadHiddenCards,
  type HiddenCardRef,
} from "../lib/hidden-cards";

type SettingsSection = "account" | "model" | "status" | "pairing" | "hidden";

interface SettingsPageProps {
  user: WebUser;
  onLogout: () => void;
}

export function SettingsPage({ user, onLogout }: SettingsPageProps) {
  const [health, setHealth] = useState<HealthSnapshot | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<ExtensionTokenInfo[] | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [hiddenCards, setHiddenCards] = useState<HiddenCardRef[]>(() => loadHiddenCards(user.id));
  const [hiddenTotal, setHiddenTotal] = useState<number | null>(null);
  const [hiddenBusy, setHiddenBusy] = useState(false);
  const [hiddenError, setHiddenError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [section, setSection] = useState<SettingsSection>(() => {
    const requested = new URLSearchParams(window.location.search).get("section");
    return requested === "model" || requested === "status" || requested === "pairing" || requested === "hidden"
      ? requested
      : "account";
  });
  const copiedTimer = useRef<number | null>(null);
  const hiddenRequest = useRef(0);

  const loadHidden = async (offset = 0) => {
    const requestId = ++hiddenRequest.current;
    setHiddenBusy(true);
    setHiddenError(null);
    try {
      const data = await listHiddenCards(offset);
      if (requestId !== hiddenRequest.current) {
        return;
      }
      const items = data.items.map((item) => ({
        cardId: item.card_id, videoId: item.video_id, title: item.title, hiddenAt: item.hidden_at,
      }));
      setHiddenCards((current) => offset === 0 ? items : [...current, ...items]);
      setHiddenTotal(data.total);
    } catch (caught) {
      if (requestId === hiddenRequest.current) {
        setHiddenError(`完整列表未能读取。${errorMessage(caught)}`);
      }
    } finally {
      if (requestId === hiddenRequest.current) {
        setHiddenBusy(false);
      }
    }
  };

  useEffect(() => {
    void loadHidden();
    return () => { hiddenRequest.current += 1; };
  }, [user.id]);

  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((snapshot) => {
        if (active) {
          setHealth(snapshot);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setHealthError(errorMessage(caught));
        }
      });
    listExtensionTokens()
      .then((items) => {
        if (active) {
          setTokens(items);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setTokens([]);
          setError(errorMessage(caught));
        }
      });
    return () => {
      active = false;
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
      }
    };
  }, []);

  const generateCode = async () => {
    setPairingBusy(true);
    setError(null);
    setNotice(null);
    setCopied(false);
    try {
      setPairing(await createPairingCode());
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPairingBusy(false);
    }
  };

  const copyCode = async () => {
    if (!pairing) {
      return;
    }
    try {
      await navigator.clipboard.writeText(pairing.code);
      setCopied(true);
      if (copiedTimer.current !== null) {
        window.clearTimeout(copiedTimer.current);
      }
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("复制失败，请手动选择配对码。");
    }
  };

  const revokeToken = async (tokenId: string) => {
    setRevokingId(tokenId);
    setError(null);
    try {
      await revokeExtensionToken(tokenId);
      setTokens(await listExtensionTokens());
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRevokingId(null);
    }
  };

  const restoreCard = async (ref: HiddenCardRef) => {
    setRestoringId(ref.cardId);
    setError(null);
    setNotice(null);
    try {
      const evidence = await getCardEvidence(ref.cardId);
      await patchCard(ref.cardId, { status: "published" });
      forgetHiddenCard(user.id, ref.cardId);
      setHiddenCards((current) => current.filter((item) => item.cardId !== ref.cardId));
      setHiddenTotal((total) => total === null ? null : Math.max(0, total - 1));
      setNotice(`已恢复「${evidence.card.user_title ?? evidence.card.title}」到所属视频。`);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        forgetHiddenCard(user.id, ref.cardId);
        setHiddenCards((current) => current.filter((item) => item.cardId !== ref.cardId));
        setHiddenTotal((total) => total === null ? null : Math.max(0, total - 1));
        setError("这张卡片已不存在，已从隐藏列表移除。");
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      setRestoringId(null);
    }
  };

  const initial = user.username.trim().charAt(0).toUpperCase() || "?";

  return (
    <div>
      <header className="page-head">
        <h1 className="h1">设置</h1>
        <p className="lede">管理账号、连接 B 站插件，或找回隐藏的卡片。</p>
      </header>

      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <NoticeBar message={notice} onDismiss={() => setNotice(null)} />

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分区">
          {(
            [
              ["account", "账号"],
              ["model", "模型"],
              ["status", "服务状态"],
              ["pairing", "扩展配对"],
              ["hidden", "隐藏的卡片"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`settings-nav-item${section === id ? " is-active" : ""}`}
              aria-current={section === id ? "page" : undefined}
              onClick={() => setSection(id)}
            >
              {label}
              {id === "hidden" && hiddenTotal !== null && (
                <span className="settings-nav-count">{hiddenTotal}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="settings-panel">
        <section className="setting-card" hidden={section !== "account"}>
          <header className="setting-head">
            <div>
              <h2 className="setting-title">账号</h2>
              <p className="setting-hint">账号数据按用户隔离。</p>
            </div>
          </header>
          <div className="setting-body is-split">
            <div className="account-line">
              <span className="account-avatar" aria-hidden="true">
                {initial}
              </span>
              <div>
                <p className="account-name">{user.username}</p>
                <p className="inline-note">创建于 {formatDateTime(user.created_at)}</p>
              </div>
            </div>
            <div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout}>
                退出登录
              </button>
            </div>
          </div>
        </section>

        <ModelSettings userId={user.id} hidden={section !== "model"} />

        <section className="setting-card" hidden={section !== "status"}>
          <header className="setting-head">
            <div>
              <h2 className="setting-title">服务状态</h2>
              <p className="setting-hint">后端与模型通道的实时状态。</p>
            </div>
          </header>
          <div className="setting-body">
            {health === null && healthError === null && (
              <div aria-busy="true">
                <SkeletonBlock className="sk-line" />
                <SkeletonBlock className="sk-line is-short" />
              </div>
            )}
            {healthError && <p className="muted">后端健康检查不可用：{healthError}</p>}
            {health && (
              <dl className="kv is-grid">
                <div>
                  <dt>服务</dt>
                  <dd>
                    {health.data.service} · {health.data.version}
                  </dd>
                </div>
                <div>
                  <dt>数据库</dt>
                  <dd>{health.data.database === "ok" ? "SQLite 正常" : health.data.database}</dd>
                </div>
                <div>
                  <dt>Worker</dt>
                  <dd>
                    {health.data.worker?.online
                      ? `在线${health.data.worker.last_seen_at ? ` · ${formatDateTime(health.data.worker.last_seen_at)}` : ""}`
                      : "离线"}
                  </dd>
                </div>
                <div>
                  <dt>模型通道</dt>
                  <dd>
                    {health.data.llm.provider} / {health.data.llm.model}
                  </dd>
                </div>
                <div>
                  <dt>模型密钥</dt>
                  <dd>{health.data.llm.configured ? "已配置" : "未配置"}</dd>
                </div>
                <div>
                  <dt>契约版本</dt>
                  <dd>{CONTRACT_VERSION}</dd>
                </div>
                <div>
                  <dt>构建时间</dt>
                  <dd>{formatDateTime(__BUILD_TIME__)}</dd>
                </div>
                <div>
                  <dt>request_id</dt>
                  <dd className="mono">{health.requestId || "—"}</dd>
                </div>
              </dl>
            )}
            <Link className="btn btn-ghost btn-sm" to="/jobs">
              打开解析队列（排查用）
            </Link>
          </div>
        </section>

        <section className="setting-card" hidden={section !== "pairing"}>
          <header className="setting-head">
            <div>
              <h2 className="setting-title">扩展配对</h2>
              <p className="setting-hint">
                在浏览器扩展里打开配对，输入一次性配对码。配对后扩展才能把 B 站字幕保存到你的视频库。
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void generateCode()}
              disabled={pairingBusy}
            >
              {pairingBusy ? "正在生成" : "生成配对码"}
            </button>
          </header>
          <div className="setting-body">
            <details className="inline-note">
              <summary>扩展还没装好？</summary>
              <p>
                Edge / Chrome 打开扩展管理 → 开启「开发者模式」→「加载解压缩的扩展」→
                选择 apps/extension/.output/chrome-mv3；装好后刷新 B 站页面。
              </p>
            </details>
            {pairing && (
              <div className="pairing-code">
                <span className="code">{pairing.code}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void copyCode()}
                >
                  {copied ? "已复制" : "复制"}
                </button>
                <span className="inline-note">
                  有效期至 {formatDateTime(pairing.expires_at)}
                </span>
              </div>
            )}

            <p className="label">已配对的客户端</p>
            {tokens === null && (
              <div aria-busy="true">
                <SkeletonBlock className="sk-line" />
                <SkeletonBlock className="sk-line is-short" />
              </div>
            )}
            {tokens !== null && tokens.length === 0 && (
              <p className="muted">还没有已配对的扩展。</p>
            )}
            {tokens !== null &&
              tokens.length > 0 &&
              tokens.map((token) => (
                <div className="token-row" key={token.token_id}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>{token.client_name}</strong>
                    <p className="inline-note">
                      扩展 {token.extension_version} · 最近使用{" "}
                      {formatDateTime(token.last_used_at)}
                    </p>
                  </div>
                  <span className={`badge ${token.revoked_at ? "is-idle" : "is-ok"}`}>
                    {token.revoked_at ? "已撤销" : "有效"}
                  </span>
                  {!token.revoked_at && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void revokeToken(token.token_id)}
                      aria-label={`撤销 ${token.client_name} 的配对`}
                      disabled={revokingId === token.token_id}
                    >
                      {revokingId === token.token_id ? "撤销中" : "撤销"}
                    </button>
                  )}
                </div>
              ))}
          </div>
        </section>

        <section className="setting-card" hidden={section !== "hidden"}>
          <header className="setting-head">
            <div>
              <h2 className="setting-title">隐藏的卡片</h2>
              <p className="setting-hint">
                隐藏只影响展示，字幕证据仍然保留在视频里。恢复后卡片会重新出现在所属视频中。
              </p>
            </div>
          </header>
          <div className="setting-body">
            <ErrorBar message={hiddenError} onDismiss={() => setHiddenError(null)} />
            {hiddenError && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={hiddenBusy}
                onClick={() => void loadHidden()}>重新读取</button>
            )}
            {hiddenBusy && hiddenCards.length === 0 ? (
              <p className="muted">正在读取隐藏的卡片…</p>
            ) : hiddenCards.length === 0 && !hiddenError ? (
              <p className="muted">没有隐藏的卡片。</p>
            ) : (
              hiddenCards.map((ref) => (
                <div className="token-row" key={ref.cardId}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>{ref.title}</strong>
                    <p className="inline-note">隐藏于 {formatDateTime(ref.hiddenAt)}</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void restoreCard(ref)}
                    disabled={restoringId !== null || hiddenBusy}
                  >
                    {restoringId === ref.cardId ? "恢复中" : "恢复显示"}
                  </button>
                </div>
              ))
            )}
            {hiddenTotal !== null && hiddenCards.length < hiddenTotal && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={hiddenBusy || restoringId !== null}
                onClick={() => void loadHidden(hiddenCards.length)}>
                {hiddenBusy ? "正在读取…" : "显示更多隐藏卡片"}
              </button>
            )}
          </div>
        </section>
        </div>
      </div>
    </div>
  );
}
