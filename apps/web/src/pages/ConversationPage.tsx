import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import type { QaThreadDetail, QaThreadMessage } from "@knowflow/contracts";

import { askQuestion, getQaThread } from "../api";
import { ErrorBar } from "../components/Bars";
import { ArrowIcon, ChevronIcon } from "../components/icons";
import { errorMessage, formatDateTime, formatRange } from "../lib/format";
import { Link } from "../router";

interface ConversationPageProps {
  threadId: string;
}

function MessageTurn({ message }: { message: QaThreadMessage }) {
  const isUser = message.role === "user";
  return (
    <article className={`thread-turn${isUser ? " is-user" : ""}`}>
      <div className="thread-role">
        {isUser ? "你" : "KnowFlow"}
        {message.model && <span className="muted"> · {message.model}</span>}
        <span className="muted"> · {formatDateTime(message.created_at)}</span>
      </div>
      <div className="thread-bubble">
        <p className="answer-text">{message.content}</p>
        {!isUser && message.citations.length > 0 && (
          <ol className="thread-citations">
            {message.citations.map((citation) => (
              <li key={`${message.id}-${citation.segment_id}`}>
                <div className="qa-cite">
                  <span className="qa-cite-index">{citation.index}</span>
                  <Link
                    to={`/videos/${citation.video_id}?t=${Math.floor(citation.start_seconds)}`}
                  >
                    {citation.video_title}
                  </Link>
                  <span className="mono muted">
                    P{citation.part_key} ·{" "}
                    {formatRange(citation.start_seconds, citation.end_seconds)}
                  </span>
                </div>
                <p className="inline-note">{citation.text}</p>
              </li>
            ))}
          </ol>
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

  // 打开历史时停在顶部（从问题读起）；只有刚追问完才滚到最新一条。
  useEffect(() => {
    if (detail && scrollOnLoadRef.current) {
      scrollOnLoadRef.current = false;
      bottomRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [detail]);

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

      <section className="thread-turns">
        {detail.messages.map((message) => (
          <MessageTurn key={message.id} message={message} />
        ))}
        <div ref={bottomRef} />
      </section>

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