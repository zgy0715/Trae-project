import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { beginModalSession } from "../lib/modal-session";

interface Props {
  open: boolean;
  labelledBy: string;
  onClose: () => void;
  drawer?: boolean;
  className?: string;
  children: ReactNode;
}

export function ModalSurface({ open, labelledBy, onClose, drawer = false, className = "", children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const outsidePress = useRef(false);
  useEffect(() => {
    const surface = ref.current;
    if (!open || !surface) return;
    return beginModalSession(surface);
  }, [open]);
  if (typeof document === "undefined") return null;
  return createPortal(<dialog ref={ref} aria-labelledby={labelledBy}
    className={`modal-surface${drawer ? " is-drawer" : ""} ${className}`}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}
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
