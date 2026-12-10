import type { ReactNode } from "react";

import { CloseIcon } from "./icons";

interface EvidencePanelProps {
  children?: ReactNode;
  onClose?: () => void;
}

/** 证据栏：引用、卡片证据在这里打开，不离开当前页。 */
export function EvidencePanel({ children, onClose }: EvidencePanelProps) {
  return (
    <div className="ev">
      <div className="ev-head">
        <p className="ev-title">证据</p>
        {onClose && (
          <button type="button" className="icon-btn" aria-label="收起证据栏" onClick={onClose}>
            <CloseIcon />
          </button>
        )}
      </div>
      {children ?? <p className="inline-note">本页还没有可展示的证据。点击回答里的引用或卡片证据时会出现在这里。</p>}
    </div>
  );
}
