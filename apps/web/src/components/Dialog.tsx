import { useId, type ReactNode } from "react";
import { ModalSurface } from "./ModalSurface";

import { CloseIcon } from "./icons";

interface DialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
  closeDisabled?: boolean;
}

export function Dialog({ open, title, children, onClose, closeDisabled = false }: DialogProps) {
  const titleId = useId();
  return (
    <ModalSurface open={open} labelledBy={titleId} onClose={onClose}>
      <div
        className="dialog-panel"
      >
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="关闭对话框" onClick={onClose} disabled={closeDisabled}>
            <CloseIcon />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </ModalSurface>
  );
}
