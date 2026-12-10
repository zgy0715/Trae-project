import { useEffect, useRef } from "react";

import type { LearningCard, LearningVideo } from "@knowflow/contracts";

import { formatRange, originalUrlAt } from "../lib/format";
import { CloseIcon, ExternalIcon } from "./icons";

const CARD_TYPE_LABELS: Record<LearningCard["type"], string> = {
  fact: "事实",
  concept: "概念",
  method: "方法",
  pitfall: "易错",
  highlight: "亮点",
  quote: "原话",
  opinion: "观点",
  context: "背景",
};

interface EvidenceDrawerProps {
  card: LearningCard | null;
  video: LearningVideo | null;
  open: boolean;
  onClose: () => void;
}

export function EvidenceDrawer({ card, video, open, onClose }: EvidenceDrawerProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => closeButtonRef.current?.focus(), 80);
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus();
    };
  }, [open]);

  if (!card || !open) {
    return null;
  }

  const firstSegment = card.evidence[0];

  return (
    <div className="drawer-root">
      <div className="drawer-veil" onClick={onClose} />
      <aside
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        tabIndex={-1}
      >
        <div className="dialog-head">
          <div>
            <p className="label">
              字幕证据 · {card.evidence.length} 段 · {CARD_TYPE_LABELS[card.type]}
            </p>
            <h2 className="h2" id="drawer-title" style={{ marginTop: "0.25rem" }}>
              {card.user_title ?? card.title}
            </h2>
            {video && <p className="inline-note">{video.title}</p>}
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭证据"
            ref={closeButtonRef}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="stack">
          <p className="drawer-text">{card.user_explanation ?? card.explanation}</p>

          {card.evidence.length === 0 && <p className="muted">这张卡片没有可展示的字幕片段。</p>}

          {card.evidence.map((segment, index) => (
            <div className="evidence-item" key={segment.segment_id}>
              <span className="mono muted">
                {String(index + 1).padStart(2, "0")} ·{" "}
                {formatRange(segment.start_seconds, segment.end_seconds)}
              </span>
              <p>{segment.text}</p>
            </div>
          ))}

          {video && firstSegment && (
            <a
              className="btn"
              href={originalUrlAt(video.original_url, firstSegment.start_seconds)}
              target="_blank"
              rel="noreferrer"
            >
              回到 B 站原视频
              <ExternalIcon />
            </a>
          )}
        </div>
      </aside>
    </div>
  );
}
