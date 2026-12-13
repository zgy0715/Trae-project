import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import type {
  QaCitation,
  QaThreadDetail,
  QaThreadMessage,
  QaThreadSummary,
} from "@knowflow/contracts";

import {
  askQuestion,
  deleteQaThread,
  getQaThread,
  listKnowledgeBases,
  listQaThreads,
  renameQaThread,
} from "../../api";
import { ErrorBar } from "../Bars";
import { Composer } from "../Composer";
import { EvidenceRail } from "../EvidenceRail";
import { SidebarIcon } from "../icons";
import { errorMessage, formatDateTime } from "../../lib/format";
import { readLastKbId, writeLastKbId } from "../../lib/last-kb";
import { PanelSlot, usePanels } from "../../lib/panels";
import { Link, navigate } from "../../router";
import { ChatComposer } from "./ChatComposer";
import { ChatList } from "./ChatList";
import { ChatMessage } from "./ChatMessage";

import "../../styles/conversation.css";

interface ChatWorkspaceProps {
  threadId: string | null;
}

/** 对话工作区：左栏会话列表 + 右栏聊天，引用统一送进全局证据栏。 */
export function ChatWorkspace({ threadId }: ChatWorkspaceProps) {
  const { openEvidence } = usePanels();

  const [threads, setThreads] = useState<QaThreadSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [threadTotal, setThreadTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const morePending = useRef(false);
  const [detail, setDetail] = useState<QaThreadDetail | null>(null);
  const [loading, setLoading] = useState(threadId !== null);
  const [error, setError] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [composeScopes, setComposeScopes] = useState<{ id: string; name: string }[] | null>(null);
  const [composeScopeId, setComposeScopeId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollOnLoadRef = useRef(false);

  const loadThreads = useCallback(async () => {
    try {
      const data = await listQaThreads({ limit: 50 });
      setThreads(data.items);
      setThreadTotal(data.total);
      setListError(null);
    } catch (caught) {
      setThreads([]);
      setListError(errorMessage(caught));
    }
  }, []);

  const loadMore = async () => {
    if (morePending.current || !threads) return;
    morePending.current = true;
    setLoadingMore(true);
    try {
      const data = await listQaThreads({ limit: 50, offset: threads.length });
      setThreads((current) => {
        const byId = new Map((current ?? []).map((item) => [item.id, item]));
        data.items.forEach((item) => byId.set(item.id, item));
        return [...byId.values()];
      });
      setThreadTotal(data.total);
      setListError(null);
    } catch (caught) {
      setListError(errorMessage(caught));
    } finally {
      morePending.current = false;
      setLoadingMore(false);
    }
  };

  const loadDetail = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await getQaThread(id));
    } catch (caught) {
      setDetail(null);
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  // 对话页空状态直接提问，不必先跳回首页。
  useEffect(() => {
    let active = true;
    listKnowledgeBases()
      .then((data) => {
        if (!active) return;
        const scopes = data.items.map((kb) => ({ id: kb.id, name: kb.name }));
        setComposeScopes(scopes);
        setComposeScopeId((current) => {
          if (current) return current;
          const last = readLastKbId();
          return last && scopes.some((scope) => scope.id === last)
            ? last
            : scopes[0]?.id ?? null;
        });
      })
      .catch(() => {
        if (active) setComposeScopes([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!threadId) {
      setDetail(null);
      setLoading(false);
      setError(null);
      return;
    }
    void loadDetail(threadId);
  }, [threadId, loadDetail]);

  // 默认选中最后一条带引用的回答；打开历史时证据栏直接有内容。
  useEffect(() => {
    if (!detail) {
      return;
    }
    const withCitations = detail.messages.filter(
      (message) => message.role === "assistant" && message.citations.length > 0,
    );
    setActiveMessageId(withCitations.at(-1)?.id ?? null);
    setActiveSegmentId(null);
  }, [detail]);

  // 桌面打开历史时停在顶部（从问题读起）；手机优先看到最新回答。
  useEffect(() => {
    if (!detail) return;
    if (scrollOnLoadRef.current) {
      scrollOnLoadRef.current = false;
      bottomRef.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (!window.matchMedia("(max-width: 64rem)").matches) return;
    const raf = window.requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ block: "end" });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [detail]);

  // 切会话时收起手机端抽屉。
  useEffect(() => {
    setListOpen(false);
  }, [threadId]);

  useEffect(() => {
    if (!listOpen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setListOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listOpen]);

  const turnIndexById = useMemo(() => {
    const map = new Map<string, number>();
    if (!detail) {
      return map;
    }
    let userCount = 0;
    for (const message of detail.messages) {
      if (message.role === "user") {
        userCount += 1;
      } else {
        map.set(message.id, Math.max(1, userCount));
      }
    }
    return map;
  }, [detail]);

  const activeMessage = detail?.messages.find((message) => message.id === activeMessageId);
  const activeCitations = activeMessage?.citations ?? [];

  const showEvidence = (message: QaThreadMessage, citation?: QaCitation) => {
    setActiveMessageId(message.id);
    setActiveSegmentId(citation?.segment_id ?? null);
    openEvidence();
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(".app-evidence .evidence-rail")
        ?.focus({ preventScroll: true });
    });
    if (citation) {
      window.requestAnimationFrame(() => {
        document
          .getElementById(`evidence-${citation.segment_id}`)
          ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  };

  const handleAsk = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = question.trim();
    if (!clean || !detail || busy) {
      return;
    }
    setBusy(true);
    setAskError(null);
    try {
      const scope = detail.thread.scope;
      await askQuestion({ type: scope.type, ids: scope.ids }, clean, detail.thread.id);
      setQuestion("");
      scrollOnLoadRef.current = true;
      await Promise.all([loadDetail(detail.thread.id), loadThreads()]);
    } catch (caught) {
      setAskError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const canAsk = Boolean(detail && detail.thread.scope.ids.length > 0);

  const handleRenameThread = async (thread: QaThreadSummary) => {
    const next = window.prompt("重命名对话", thread.title);
    if (next === null || !next.trim() || next.trim() === thread.title) {
      return;
    }
    try {
      await renameQaThread(thread.id, next.trim());
      await loadThreads();
      if (thread.id === threadId) {
        await loadDetail(thread.id);
      }
    } catch (caught) {
      setListError(errorMessage(caught));
    }
  };

  const handleDeleteThread = async (thread: QaThreadSummary) => {
    if (!window.confirm(`删除对话《${thread.title}》？此操作不能撤销。`)) {
      return;
    }
    try {
      await deleteQaThread(thread.id);
      if (thread.id === threadId) {
        setDetail(null);
        navigate("/conversations");
      }
      await loadThreads();
    } catch (caught) {
      setListError(errorMessage(caught));
    }
  };

  const handleNewAsk = async (text: string) => {
    if (!composeScopeId) {
      setAskError("还没有可提问的知识库，先去知识库创建一个。");
      return false;
    }
    setBusy(true);
    setAskError(null);
    try {
      writeLastKbId(composeScopeId);
      const response = await askQuestion({ type: "kb", ids: [composeScopeId] }, text, null);
      navigate(`/conversations/${response.thread_id}`);
      return true;
    } catch (caught) {
      setAskError(errorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="chat-page">
      <ChatList
        threads={threads}
        activeId={threadId}
        open={listOpen}
        error={listError}
        onNew={() => navigate("/conversations")}
        onNavigate={() => setListOpen(false)}
        onClose={() => setListOpen(false)}
        onDelete={(thread) => void handleDeleteThread(thread)}
        onRename={(thread) => void handleRenameThread(thread)}
        total={threadTotal}
        loadingMore={loadingMore}
        onLoadMore={() => void loadMore()}
      />

      {listOpen && (
        <button
          type="button"
          className="chat-veil"
          aria-label="关闭会话列表"
          onClick={() => setListOpen(false)}
        />
      )}

      <main className={`chat-main${threadId === null ? " is-empty" : ""}`}>
        {threadId === null && (
          <div className="chat-empty">
            <div className="chat-empty-intro">
              <h1 className="h2">开始一段新对话</h1>
              <p className="inline-note">
                选一个知识库直接提问，回答会带字幕引用；也可以从会话列表打开历史会话继续追问。
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-sm chat-empty-list"
                onClick={() => setListOpen(true)}
              >
                <SidebarIcon />
                会话列表
              </button>
            </div>
            <div className="chat-empty-compose">
              {composeScopes === null ? (
                <p className="inline-note">正在读取知识库…</p>
              ) : composeScopes.length === 0 ? (
                <p className="inline-note">
                  还没有知识库，先<Link to="/knowledge">创建一个</Link>，再回来提问。
                </p>
              ) : (
                <Composer
                  scopes={composeScopes}
                  scopeId={composeScopeId}
                  onScopeChange={(id) => {
                    setComposeScopeId(id);
                    writeLastKbId(id);
                  }}
                  onSubmit={handleNewAsk}
                  busy={busy}
                  placeholder="问这个知识库，例如：最核心的几个主题是什么？"
                  hint={
                    askError ? <span className="inline-note">{askError}</span> : null
                  }
                />
              )}
            </div>
          </div>
        )}

        {threadId !== null && loading && !detail && (
          <p className="inline-note chat-loading">正在读取对话…</p>
        )}

        {threadId !== null && !loading && !detail && (
          <div className="empty">
            <h2>无法打开这条对话</h2>
            <p>{error ?? "对话不存在或已被删除。"}</p>
            <Link className="btn btn-sm" to="/conversations">
              返回对话列表
            </Link>
          </div>
        )}

        {detail && (
          <>
            <header className="chat-main-head">
              <button
                type="button"
                className="icon-btn chat-toggle"
                aria-label="打开会话列表"
                aria-expanded={listOpen}
                onClick={() => setListOpen(true)}
              >
                <SidebarIcon />
              </button>
              <div className="chat-main-titles">
                <h1 className="chat-title">{detail.thread.title}</h1>
                <div className="chat-meta">
                  <span className="tag">{detail.thread.scope.label}</span>
                  <span className="tag">{detail.messages.length} 条消息</span>
                  <span className="inline-note">
                    创建于 {formatDateTime(detail.thread.created_at)}
                  </span>
                </div>
              </div>
            </header>

            <div className="chat-messages">
              {detail.messages.map((message, index) => (
                <ChatMessage
                  key={message.id}
                  message={message}
                  index={index}
                  turnIndex={turnIndexById.get(message.id) ?? 1}
                  onCitation={showEvidence}
                  onShowEvidence={(target) => showEvidence(target)}
                />
              ))}
              <div ref={bottomRef} />
            </div>

            <div className="chat-bottom">
              <ErrorBar message={askError} onDismiss={() => setAskError(null)} />
              {canAsk ? (
                <ChatComposer
                  value={question}
                  scopeLabel={detail.thread.scope.label}
                  busy={busy}
                  onChange={setQuestion}
                  onSubmit={handleAsk}
                />
              ) : (
                <p className="inline-note">
                  这条对话的范围已被删除，不能再追问；历史内容仍可回看。
                </p>
              )}
            </div>
          </>
        )}
      </main>

      {detail && activeCitations.length > 0 && (
        <PanelSlot side="evidence">
          <EvidenceRail
            citations={activeCitations}
            turnIndex={activeMessage ? (turnIndexById.get(activeMessage.id) ?? 1) : 1}
            activeSegmentId={activeSegmentId}
            onSelect={(citation) => {
              setActiveSegmentId(citation.segment_id);
              document
                .getElementById(`evidence-${citation.segment_id}`)
                ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }}
            emptyText="这条回答没有可用的字幕引用。"
          />
        </PanelSlot>
      )}
    </div>
  );
}
