import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import type { QaCitation, QaThreadDetail, QaThreadMessage } from "@knowflow/contracts";

import { askQuestion, getQaThread } from "../api";
import { ErrorBar } from "../components/Bars";
import { EvidenceRail } from "../components/EvidenceRail";
import { ArrowIcon, ChevronIcon } from "../components/icons";
import { evidenceId } from "../lib/evidence";
import { errorMessage, formatDateTime } from "../lib/format";
import { Link } from "../router";

interface ConversationPageProps {
  threadId: string;
}

interface MessageTurnProps {
  message: QaThreadMessage;
  turnIndex: number;
  active: boolean;
  onCitation: (message: QaThreadMessage, citation: QaCitation) => void;
  onShowEvidence: (message: QaThreadMessage) => void;
}

function MessageTurn({
  message,
  turnIndex,
  active,
  onCitation,
  onShowEvidence,
}: MessageTurnProps) {
  const isUser = message.role === "user";
  return (
    <article className={`thread-turn${isUser ? " is-user" : ""}${active ? " is-evidence-active" : ""}`}>
      <div className="thread-role">
        {isUser ? "你" : "KnowFlow"}
        {!isUser && <span className="qa-turn-index">第 {turnIndex} 轮</span>}
        {message.model && <span className="muted"> · {message.model}</span>}
        <span className="muted"> · {formatDateTime(message.created_at)}</span>
      </div>
      <div className="thread-bubble">
        <p className="answer-text">{message.content}</p>
        {!isUser && (
          <div className="thread-turn-cites">
            {message.citations.slice(0, 6).map((citation) => (
              <button
                key={`${message.id}-${citation.segment_id}`}
                type="button"
                className="thread-cite-chip mono"
                onClick={() => onCitation(message, citation)}
              >
                {evidenceId(citation.index)}
              </button>
            ))}
            {message.citations.length > 6 && (
              <button
                type="button"
                className="thread-cite-chip"
                onClick={() => onShowEvidence(message)}
              >
                +{message.citations.length - 6}
              </button>
            )}
            {message.citations.length > 0 && (
              <button
                type="button"
                className="thread-evidence-link"
                onClick={() => onShowEvidence(message)}
              >
                查看全部证据
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/** 一条对话：回看每条回答与引用，并在同一范围里继续追问。 */
export function ConversationPage({ threadId }: ConversationPageProps) {
  const [detail, setDetail] = useState<QaThreadDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollOnLoadRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await getQaThread(threadId));
    } catch (caught) {
      setDetail(null);
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [threadId]);

  useEffect(() => {
    void load();
  }, [load]);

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

  // 打开历史时停在顶部（从问题读起）；只有刚追问完才滚到最新一条。
  useEffect(() => {
    if (detail && scrollOnLoadRef.current) {
      scrollOnLoadRef.current = false;
      bottomRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [detail]);

  const turnIndexById = new Map<string, number>();
  if (detail) {
    let userCount = 0;
    for (const message of detail.messages) {
      if (message.role === "user") {
        userCount += 1;
      } else if (message.role === "assistant") {
        turnIndexById.set(message.id, Math.max(1, userCount));
      }
    }
  }

  const activeMessage = detail?.messages.find((message) => message.id === activeMessageId);
  const activeCitations =
    activeMessage?.role === "assistant" ? activeMessage.citations : [];

  const showEvidence = (message: QaThreadMessage, citation?: QaCitation) => {
    setActiveMessageId(message.id);
    setActiveSegmentId(citation?.segment_id ?? null);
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
      await askQuestion(
        { type: detail.thread.scope.type, ids: detail.thread.scope.ids },
        clean,
        threadId,
      );
      setQuestion("");
      scrollOnLoadRef.current = true;
      await load();
    } catch (caught) {
      setAskError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) {
    return <p className="inline-note">正在读取对话…</p>;
  }

  if (!detail) {
    return (
      <div className="empty">
        <h2>无法打开这条对话</h2>
        <p>{error ?? "对话不存在或已被删除。"}</p>
        <Link className="btn btn-sm" to="/conversations">
          返回对话列表
        </Link>
      </div>
    );
  }

  const canAsk = detail.thread.scope.ids.length > 0;

  return (
    <div className="conversation">
      <header className="page-head">
        <nav className="crumbs" aria-label="面包屑">
          <Link to="/conversations">对话</Link>
          <ChevronIcon />
          <span>当前会话</span>
        </nav>
        <h1 className="h1 is-clamp-2">{detail.thread.title}</h1>
        <div className="meta-row">
          <span className="tag">{detail.thread.scope.label}</span>
          <span className="tag">{detail.messages.length} 条消息</span>
          <span className="tag">创建于 {formatDateTime(detail.thread.created_at)}</span>
        </div>
      </header>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      <div className="conversation-layout">
        <section className="thread-turns">
          {detail.messages.map((message) => (
            <MessageTurn
              key={message.id}
              message={message}
              turnIndex={turnIndexById.get(message.id) ?? 1}
              active={message.id === activeMessageId}
              onCitation={(target, citation) => showEvidence(target, citation)}
              onShowEvidence={(target) => showEvidence(target)}
            />
          ))}
          <div ref={bottomRef} />
        </section>

        <div className="thread-evidence">
          <EvidenceRail
            citations={activeCitations}
            turnIndex={
              activeMessage ? (turnIndexById.get(activeMessage.id) ?? 1) : 1
            }
            activeSegmentId={activeSegmentId}
            onSelect={(citation) => {
              setActiveSegmentId(citation.segment_id);
              document
                .getElementById(`evidence-${citation.segment_id}`)
                ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }}
            emptyText="这条回答没有可用的字幕引用。"
          />
        </div>
      </div>

      <ErrorBar message={askError} onDismiss={() => setAskError(null)} />

      {canAsk ? (
        <form className="qa-form thread-ask" onSubmit={handleAsk}>
          <label className="sr-only" htmlFor="thread-ask-input">
            继续追问
          </label>
          <input
            id="thread-ask-input"
            className="input"
            value={question}
            maxLength={500}
            onChange={(event) => setQuestion(event.currentTarget.value)}
            placeholder="在这个范围里继续问…"
            disabled={busy}
          />
          <button type="submit" className="btn" disabled={busy || !question.trim()}>
            {busy ? "检索中" : "追问"}
            <ArrowIcon />
          </button>
        </form>
      ) : (
        <p className="inline-note">这条对话的范围已被删除，不能再追问；历史内容仍可回看。</p>
      )}
      <p className="inline-note">
        {question.length}/500 · 追问沿用这条对话原来的范围，回答仍只引用字幕证据。
      </p>
    </div>
  );
}