import { useState, type CSSProperties } from "react";

import type { QaThreadSummary } from "@knowflow/contracts";

import { CloseIcon, EditIcon, PlusIcon, SearchIcon } from "../icons";
import { Link } from "../../router";

function dayBucket(value: string): "今天" | "昨天" | "更早" {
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
  return days === 1 ? "昨天" : "更早";
}

interface ChatListProps {
  threads: QaThreadSummary[] | null;
  activeId: string | null;
  open: boolean;
  error: string | null;
  onNew: () => void;
  onNavigate: () => void;
  onClose: () => void;
  onDelete: (thread: QaThreadSummary) => void;
  onRename: (thread: QaThreadSummary) => void;
  total?: number;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}

/** 左栏：按今天/昨天/更早分组的会话列表，窄屏时变成抽屉。 */
export function ChatList({
  threads,
  activeId,
  open,
  error,
  onNew,
  onNavigate,
  onClose,
  onDelete,
  onRename,
  total = 0,
  loadingMore = false,
  onLoadMore,
}: ChatListProps) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const ordered = [...(threads ?? [])]
    .filter(
      (thread) =>
        !needle ||
        thread.title.toLowerCase().includes(needle) ||
        thread.scope.label.toLowerCase().includes(needle),
    )
    .sort((left, right) => right.last_message_at.localeCompare(left.last_message_at));
  const groups: { label: string; items: QaThreadSummary[] }[] = [];
  for (const thread of ordered) {
    const label = dayBucket(thread.last_message_at);
    const last = groups.at(-1);
    if (last && last.label === label) {
      last.items.push(thread);
    } else {
      groups.push({ label, items: [thread] });
    }
  }

  return (
    <aside className={`chat-side${open ? " is-open" : ""}`} aria-label="会话列表">
      <div className="chat-side-head">
        <h2 className="chat-side-title">对话</h2>
        <button type="button" className="btn btn-ghost btn-sm chat-new" onClick={onNew}>
          <PlusIcon />
          新对话
        </button>
        <button
          type="button"
          className="icon-btn chat-side-close"
          aria-label="关闭会话列表"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>

      <label className="search chat-side-search">
        <SearchIcon />
        <span className="sr-only">搜索对话</span>
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
          placeholder="搜索对话标题或范围"
          autoComplete="off"
        />
      </label>

      {threads === null && (
        <div className="chat-side-loading" aria-busy="true">
          <span className="skeleton" style={{ height: "2.5rem", borderRadius: "0.75rem" }} />
          <span className="skeleton" style={{ height: "2.5rem", borderRadius: "0.75rem" }} />
          <span className="skeleton" style={{ height: "2.5rem", borderRadius: "0.75rem" }} />
        </div>
      )}

      {error && <p className="chat-side-error">{error}</p>}

      {threads !== null && threads.length === 0 && (
        <p className="inline-note">还没有对话。点「新对话」直接选知识库提问。</p>
      )}

      {threads !== null && threads.length > 0 && groups.length === 0 && (
        <p className="inline-note">没有匹配的对话，换个关键词试试。</p>
      )}

      {groups.map((group) => (
        <section className="chat-group" key={group.label}>
          <p className="chat-group-label">
            {group.label}
            <span>{group.items.length}</span>
          </p>
          <div className="chat-group-list">
            {group.items.map((thread, index) => (
              <div className="chat-item-row" key={thread.id}>
                <Link
                  to={`/conversations/${thread.id}`}
                  className={`chat-item${thread.id === activeId ? " is-active" : ""}`}
                  style={{ "--i": Math.min(index, 8) } as CSSProperties}
                  onClick={onNavigate}
                  aria-current={thread.id === activeId ? "page" : undefined}
                >
                  <span className="chat-item-title">{thread.title}</span>
                  <span className="chat-item-meta">
                    <span>{thread.scope.label}</span>
                    <span>{thread.message_count} 条</span>
                  </span>
                </Link>
                <button
                  type="button"
                  className="icon-btn chat-item-rename"
                  aria-label={`重命名对话 ${thread.title}`}
                  title="重命名对话"
                  onClick={() => onRename(thread)}
                >
                  <EditIcon />
                </button>
                <button
                  type="button"
                  className="icon-btn chat-item-delete"
                  aria-label={`删除对话 ${thread.title}`}
                  title="删除对话"
                  onClick={() => onDelete(thread)}
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
      {threads && threads.length < total && onLoadMore && (
        <button type="button" className="btn btn-ghost btn-sm" disabled={loadingMore} onClick={onLoadMore}>
          {loadingMore ? "正在读取…" : `更早的对话（还有 ${total - threads.length} 条）`}
        </button>
      )}
    </aside>
  );
}
