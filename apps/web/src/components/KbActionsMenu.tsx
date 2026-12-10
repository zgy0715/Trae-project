import { useEffect, useState } from "react";

import { TrashIcon } from "./icons";

interface KbActionsMenuProps {
  archived: boolean;
  busy: boolean;
  onArchive: () => void;
  onDelete: () => void;
}

/** 知识库详情页的更多操作：归档/恢复与删除，避免工具条继续变长。 */
export function KbActionsMenu({
  archived,
  busy,
  onArchive,
  onDelete,
}: KbActionsMenuProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    const close = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".menu")) {
        return;
      }
      setOpen(false);
    };
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);

  return (
    <div className="menu is-float">
      <button
        type="button"
        className="icon-btn"
        aria-label="更多操作"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        disabled={busy}
      >
        ⋯
      </button>
      {open && (
        <div className="menu-list">
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onArchive();
            }}
            disabled={busy}
          >
            {archived ? "恢复使用" : "归档"}
          </button>
          <button
            type="button"
            className="menu-item"
            style={{ color: "var(--danger)" }}
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            <TrashIcon />
            删除…
          </button>
        </div>
      )}
    </div>
  );
}