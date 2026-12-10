import type { ReactNode } from "react";

interface EmptyStateProps {
  title: string;
  body?: string;
  actions?: ReactNode;
}

/** 列表与首页共用的空状态：一句话说清现状，再给一个能点的下一步。 */
export function EmptyState({ title, body, actions }: EmptyStateProps) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}
