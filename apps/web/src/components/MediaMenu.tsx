import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

interface MediaMenuProps {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  archived: boolean;
  busy: boolean;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
  onClose: () => void;
}

/** 视频卡片操作菜单：portal 到 body，压过吸顶筛选栏，找不到空间时上下翻转。 */
export function MediaMenu({
  anchor,
  open,
  archived,
  busy,
  onArchive,
  onRestore,
  onDelete,
  onClose,
}: MediaMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 136;
    const height = 92;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - height - 6);
    }
    setPosition({ left, top });
  }, [anchor, open]);

  useEffect(() => {
    if (!open) return;
    const focusFirst = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
      anchor.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !anchor.current?.contains(target)) {
        onClose();
      }
    };
    const onScroll = () => onClose();
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.cancelAnimationFrame(focusFirst);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, onClose, open]);

  if (!open || !position) return null;

  const run = (action: () => void) => {
    anchor.current?.focus();
    action();
  };

  return createPortal(
    <div
      ref={menuRef}
      className="media-menu-portal"
      role="menu"
      aria-label="视频操作"
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
    >
      {archived ? (
        <button type="button" role="menuitem" onClick={() => run(onRestore)} disabled={busy}>
          恢复
        </button>
      ) : (
        <button type="button" role="menuitem" onClick={() => run(onArchive)} disabled={busy}>
          归档
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="is-danger"
        onClick={() => run(onDelete)}
        disabled={busy}
      >
        删除…
      </button>
    </div>,
    document.body,
  );
}