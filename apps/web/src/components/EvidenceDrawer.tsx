import { useEffect, useRef } from "react";

import type { LearningCard, LearningVideo } from "@knowflow/contracts";

import { formatRange, originalUrlAt } from "../lib/format";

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
    const timer = window.setTimeout(() => closeButtonRef.current?.focus(), 30);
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

  if (!card) {
    return null;
  }

  const firstSegment = card.evidence[0];

  return (
    <div className={`drawer-root${open ? " is-open" : ""}`} aria-hidden={!open}>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        tabIndex={-1}
      >
        <div className="drawer-head">
          <div>
            <p className="drawer-kicker">字幕证据</p>
            <h2 id="drawer-title">{card.user_title ?? card.title}</h2>
          </div>
          <button
            type="button"
            className="icon-btn drawer-close"
            aria-label="关闭证据"
            ref={closeButtonRef}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="drawer-body">
          <p className="drawer-summary">{card.user_explanation ?? card.explanation}</p>
          {card.evidence.length === 0 && (
            <p className="muted">这张卡片没有可展示的字幕片段。</p>
          )}
          {card.evidence.map((segment) => (
            <div className="evidence-block" key={segment.segment_id}>
              <span className="evidence-time">
                {formatRange(segment.start_seconds, segment.end_seconds)}
              </span>
              <p className="evidence-text">{segment.text}</p>
            </div>
          ))}
        </div>

        <div className="drawer-foot">
          {video && (
            <>
              <a
                className="btn btn-secondary drawer-link"
                href={originalUrlAt(video.original_url, firstSegment?.start_seconds ?? 0)}
                target="_blank"
                rel="noreferrer"
              >
                回到 B 站原视频
              </a>
              <p className="drawer-hint">在新标签页打开，并带上这段字幕的起跳时间。</p>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
