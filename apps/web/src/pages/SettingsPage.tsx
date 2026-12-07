import { useEffect, useRef, useState } from "react";

import { CONTRACT_VERSION } from "@knowflow/contracts";

import {
  ApiRequestError,
  createPairingCode,
  fetchHealth,
  getCardEvidence,
  listExtensionTokens,
  patchCard,
  revokeExtensionToken,
  type ExtensionTokenInfo,
  type HealthSnapshot,
  type PairingCode,
  type WebUser,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { Reveal } from "../components/Reveal";
import { SkeletonBlock } from "../components/Skeleton";
import { errorMessage, formatDateTime } from "../lib/format";
import {
  forgetHiddenCard,
  loadHiddenCards,
  type HiddenCardRef,
} from "../lib/hidden-cards";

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
  const [hiddenCards, setHiddenCards] = useState<HiddenCardRef[]>(() => loadHiddenCards());
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const copiedTimer = useRef<number | null>(null);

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
      await patchCard(ref.cardId, { status: "suggested" });
      forgetHiddenCard(ref.cardId);
      setHiddenCards(loadHiddenCards());
      setNotice(
        `已恢复「${evidence.card.user_title ?? evidence.card.title}」到所属视频。`,
      );
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        forgetHiddenCard(ref.cardId);
        setHiddenCards(loadHiddenCards());
        setError("这张卡片已不存在，已从隐藏列表移除。");
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div>
      <div className="page-head">
        <h1 className="display">设置</h1>
        <p className="page-sub">账号、扩展配对与你隐藏的卡片。</p>
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />
      <NoticeBar message={notice} />

      <div className="settings-grid">
        <Reveal index={0}>
          <section className="settings-card" aria-labelledby="account-title">
            <h2 id="account-title">账号</h2>
            <dl className="settings-list">
              <div>
                <dt>用户名</dt>
                <dd>{user.username}</dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatDateTime(user.created_at)}</dd>
              </div>
            </dl>
            <button type="button" className="btn btn-secondary" onClick={onLogout}>
              退出登录
            </button>
          </section>
        </Reveal>

        <Reveal index={1}>
          <section className="settings-card" aria-labelledby="pairing-title">
            <h2 id="pairing-title">扩展配对</h2>
            <p>
              在浏览器扩展中打开配对面板，输入下方一次性配对码。
              配对成功后，扩展可以把 B 站字幕保存到你的视频库。
            </p>
            <button
              type="button"
              className="btn"
              onClick={() => void generateCode()}
              disabled={pairingBusy}
            >
              {pairingBusy ? "正在生成" : "生成配对码"}
            </button>

            {pairing && (
              <div className="code-box">
                <span className="code">{pairing.code}</span>
                <div className="code-meta">
                  <span className="fineprint">
                    有效期至 {formatDateTime(pairing.expires_at)}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() => void copyCode()}
                  >
                    {copied ? "已复制" : "复制配对码"}
                  </button>
                </div>
              </div>
            )}

            <h3 className="settings-subtitle">已配对的客户端</h3>
            {tokens === null && (
              <div aria-busy="true">
                <SkeletonBlock className="skeleton-line" />
                <SkeletonBlock className="skeleton-line skeleton-line-short" />
              </div>
            )}
            {tokens !== null && tokens.length === 0 && (
              <p className="muted">还没有已配对的扩展。</p>
            )}
            {tokens !== null && tokens.length > 0 && (
              <ul className="token-list">
                {tokens.map((token) => (
                  <li className="token-row" key={token.token_id}>
                    <div className="token-info">
                      <strong>{token.client_name}</strong>
                      <span className="fineprint">
                        扩展 {token.extension_version} · 最近使用{" "}
                        {formatDateTime(token.last_used_at)}
                      </span>
                      <span className={`badge ${token.revoked_at ? "is-idle" : "is-ok"}`}>
                        {token.revoked_at ? "已撤销" : "有效"}
                      </span>
                    </div>
                    {!token.revoked_at && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-small"
                        onClick={() => void revokeToken(token.token_id)}
                        disabled={revokingId === token.token_id}
                      >
                        {revokingId === token.token_id ? "正在撤销" : "撤销"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Reveal>

        <Reveal index={2}>
          <section className="settings-card" aria-labelledby="hidden-title">
            <h2 id="hidden-title">隐藏的卡片</h2>
            <p>
              隐藏只影响你的学习结果，字幕证据仍然保留在视频里。
              恢复后卡片会重新出现在所属视频中。
            </p>
            {hiddenCards.length === 0 ? (
              <p className="muted">没有隐藏的卡片。</p>
            ) : (
              <ul className="hidden-list">
                {hiddenCards.map((ref) => (
                  <li className="hidden-row" key={ref.cardId}>
                    <div className="token-info">
                      <strong>{ref.title}</strong>
                      <span className="fineprint">
                        隐藏于 {formatDateTime(ref.hiddenAt)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => void restoreCard(ref)}
                      disabled={restoringId === ref.cardId}
                    >
                      {restoringId === ref.cardId ? "正在恢复" : "恢复显示"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </Reveal>
      </div>

      <Reveal index={3}>
        <details className="diagnostics">
          <summary>诊断</summary>
          {health === null && healthError === null && (
            <div aria-busy="true" className="diag-loading">
              <SkeletonBlock className="skeleton-line" />
              <SkeletonBlock className="skeleton-line skeleton-line-short" />
            </div>
          )}
          {healthError && <p className="muted">后端健康检查不可用：{healthError}</p>}
          {health && (
            <dl className="diag-list">
              <div className="diag-row">
                <dt>服务</dt>
                <dd>{health.data.service}</dd>
              </div>
              <div className="diag-row">
                <dt>版本</dt>
                <dd>{health.data.version}</dd>
              </div>
              <div className="diag-row">
                <dt>后端阶段</dt>
                <dd>{health.data.phase}</dd>
              </div>
              <div className="diag-row">
                <dt>数据库</dt>
                <dd>{health.data.database === "ok" ? "SQLite 查询正常" : health.data.database}</dd>
              </div>
              <div className="diag-row">
                <dt>模型通道</dt>
                <dd>
                  {health.data.llm.provider} / {health.data.llm.model}
                </dd>
              </div>
              <div className="diag-row">
                <dt>模型密钥</dt>
                <dd>{health.data.llm.configured ? "已配置" : "未配置"}</dd>
              </div>
              <div className="diag-row">
                <dt>技术栈</dt>
                <dd>React 19 + TypeScript + Vite · FastAPI + SQLite · WXT MV3</dd>
              </div>
              <div className="diag-row">
                <dt>request_id</dt>
                <dd>{health.requestId || "—"}</dd>
              </div>
              <div className="diag-row">
                <dt>契约版本</dt>
                <dd>{CONTRACT_VERSION}</dd>
              </div>
              <div className="diag-row">
                <dt>构建时间</dt>
                <dd>{formatDateTime(__BUILD_TIME__)}</dd>
              </div>
            </dl>
          )}
        </details>
      </Reveal>
    </div>
  );
}
