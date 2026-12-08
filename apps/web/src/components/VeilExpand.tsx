import { useEffect, type ReactNode } from "react";

import { CloseIcon } from "./icons";

interface VeilExpandProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * 遮罩展开：从卡片位置放大成整块面板（clip-path + scale）。
 * Esc、点遮罩、关闭按钮都能退出；打开期间锁滚动。
 */
export function VeilExpand({ open, title, onClose, children }: VeilExpandProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="veil-expand" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        className="veil-expand-veil"
        onClick={onClose}
        aria-label="关闭"
        tabIndex={-1}
      />
      <div className="veil-expand-panel">
        <header className="veil-expand-head">
          <h2 className="h2">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <CloseIcon />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
