import { useCallback, useEffect, useState } from "react";

import type { QaThreadSummary } from "@knowflow/contracts";

import { listQaThreads } from "../api";
import { ErrorBar } from "../components/Bars";
import { ChatIcon, ChevronIcon, RefreshIcon } from "../components/icons";
import { errorMessage, formatDateTime } from "../lib/format";
import { Link } from "../router";

/** 对话历史：所有问过的会话，点进去可以回看引用并继续追问。 */
export function ConversationsPage() {
  const [threads, setThreads] = useState<QaThreadSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await listQaThreads({ limit: 50 });
      setThreads(data.items);
    } catch (caught) {
      setThreads([]);
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <header className="page-head">
        <div className="page-head-row">
          <h1 className="h1">对话</h1>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>
            <RefreshIcon />
            刷新
          </button>
        </div>
        <p className="lede">
          问过的问题都留在这里。打开一条可以看引用出处，也可以接着问，范围不会变。
        </p>
      </header>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {threads === null && <p className="inline-note">正在读取对话…</p>}

      {threads !== null && threads.length === 0 && (
        <div className="empty">
          <ChatIcon />
          <h2>还没有对话</h2>
          <p>在首页问知识库，或在视频页问这个视频，会话会自动保存在这里。</p>
          <Link className="btn btn-sm" to="/">
            回首页提问
          </Link>
        </div>
      )}

      {threads !== null && threads.length > 0 && (
        <section className="block">
          <div className="block-head">
            <h2 className="h2">全部对话</h2>
            <span className="block-count">{threads.length} 条</span>
          </div>
          <div className="vlist">
            {threads.map((thread) => (
              <Link className="vrow" key={thread.id} to={`/conversations/${thread.id}`}>
                <div className="vrow-main">
                  <div className="vrow-title-row">
                    <h3 className="vrow-title">{thread.title}</h3>
                  </div>
                  <div className="vrow-meta">
                    <span>{thread.scope.label}</span>
                    <span>{thread.message_count} 条消息</span>
                    <span>{formatDateTime(thread.last_message_at)}</span>
                  </div>
                </div>
                <div className="vrow-side">
                  <ChevronIcon />
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}