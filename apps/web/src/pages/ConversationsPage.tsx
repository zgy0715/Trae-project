import { useCallback, useEffect, useMemo, useState } from "react";

import type { QaThreadSummary } from "@knowflow/contracts";

import { listQaThreads } from "../api";
import { ErrorBar } from "../components/Bars";
import { ChatIcon, ChevronIcon, RefreshIcon } from "../components/icons";
import { ThreadGridSkeleton } from "../components/Skeleton";
import { errorMessage, formatDateTime } from "../lib/format";
import { Link } from "../router";

function dayLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "更早";
  }
  const startOfDay = (input: Date) =>
    new Date(input.getFullYear(), input.getMonth(), input.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) {
    return "今天";
  }
  if (days === 1) {
    return "昨天";
  }
  return date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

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

  const groups = useMemo(() => {
    const map = new Map<string, QaThreadSummary[]>();
    const ordered = [...(threads ?? [])].sort((left, right) =>
      right.last_message_at.localeCompare(left.last_message_at),
    );
    for (const thread of ordered) {
      const key = dayLabel(thread.last_message_at);
      const bucket = map.get(key);
      if (bucket) {
        bucket.push(thread);
      } else {
        map.set(key, [thread]);
      }
    }
    return [...map.entries()].map(([label, items]) => ({ label, items }));
  }, [threads]);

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

      {threads === null && <ThreadGridSkeleton />}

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

      {groups.map((group) => (
        <section className="thread-section" key={group.label}>
          <div className="day-head">
            <span className="day-label">{group.label}</span>
            <span className="day-count">{group.items.length} 条</span>
          </div>
          <div className="thread-grid">
            {group.items.map((thread) => (
              <Link className="thread-card" key={thread.id} to={`/conversations/${thread.id}`}>
                <h3 className="thread-q">{thread.title}</h3>
                <div className="thread-meta">
                  <span className="thread-scope">{thread.scope.label}</span>
                  <span>{thread.message_count} 条消息</span>
                  <span>{formatDateTime(thread.last_message_at)}</span>
                  <ChevronIcon className="thread-arrow" />
                </div>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
