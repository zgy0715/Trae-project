import type { ReactNode } from "react";

interface ContextPanelProps {
  title: string;
  children: ReactNode;
}

/** 页面级上下文栏容器：列表、筛选、目录都放这里。 */
export function ContextPanel({ title, children }: ContextPanelProps) {
  return (
    <div className="ctx">
      <p className="ctx-title">{title}</p>
      {children}
    </div>
  );
}
