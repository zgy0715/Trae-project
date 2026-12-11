import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { beginModalSession } from "../lib/modal-session";

interface Props {
  open: boolean;
  labelledBy: string;
  onClose: () => void;
  /** 浏览器跳过 cancel 直接关闭时调用；返回 true 表示内容还没保存、要重新打开。 */
  onForcedClose?: () => boolean;
  drawer?: boolean;
  className?: string;
  children: ReactNode;
}

// dialog.close() 触发的 close 事件是排队投递的：StrictMode 重新挂载时，
// 旧会话的 close 会落到新监听器上，必须按时间窗忽略，不能当成用户关闭。
const selfCloseUntil = new WeakMap<HTMLDialogElement, number>();
const SELF_CLOSE_WINDOW_MS = 200;

export function ModalSurface({
  open, labelledBy, onClose, onForcedClose, drawer = false, className = "", children,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const outsidePress = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onForcedCloseRef = useRef(onForcedClose);
  onForcedCloseRef.current = onForcedClose;

  useEffect(() => {
    const surface = ref.current;
    if (!open || !surface) return;
    let disposed = false;
    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };
    const handleClose = () => {
      if (disposed) return;
      if (performance.now() <= (selfCloseUntil.get(surface) ?? 0)) return;
      // Chromium 连按两次 Esc 会跳过 cancel 事件直接关闭：内容没保存时按调用方要求保留。
      if (onForcedCloseRef.current?.()) {
        setTimeout(() => {
          if (disposed || surface.open) return;
          surface.showModal();
          surface.querySelector<HTMLElement>(
            "[autofocus], input:not(:disabled), textarea:not(:disabled), select:not(:disabled)",
          )?.focus({ preventScroll: true });
        }, 0);
        return;
      }
      onCloseRef.current();
    };
    surface.addEventListener("cancel", handleCancel);
    surface.addEventListener("close", handleClose);
    const dispose = beginModalSession(surface);
    return () => {
      disposed = true;
      surface.removeEventListener("cancel", handleCancel);
      surface.removeEventListener("close", handleClose);
      selfCloseUntil.set(surface, performance.now() + SELF_CLOSE_WINDOW_MS);
      dispose();
    };
  }, [open]);
  if (typeof document === "undefined") return null;
  return createPortal(<dialog ref={ref} aria-labelledby={labelledBy}
    className={`modal-surface${drawer ? " is-drawer" : ""} ${className}`}
    onPointerDown={(event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      outsidePress.current = event.target === event.currentTarget && (
        event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
      );
    }}
    onClick={(event) => {
      if (outsidePress.current && event.target === event.currentTarget) onClose();
      outsidePress.current = false;
    }}>
    {children}
  </dialog>, document.body);
}
