import { useEffect, useState } from "react";

import type { QaCitation } from "@knowflow/contracts";

import { getVideo } from "../api";
import { evidenceId } from "../lib/evidence";
import { formatRange, originalUrlAt } from "../lib/format";
import { ExternalIcon } from "./icons";
import { Link } from "../router";

interface EvidenceRailProps {
  citations: QaCitation[];
  turnIndex: number;
  kbNames?: Record<string, string>;
  activeSegmentId?: string | null;
  emptyText?: string;
  onSelect?: (citation: QaCitation) => void;
}

function EvidenceItem({
  citation,
  turnIndex,
  kbNames,
  active,
  onSelect,
}: {
  citation: QaCitation;
  turnIndex: number;
  kbNames?: Record<string, string>;
  active: boolean;
  onSelect?: (citation: QaCitation) => void;
}) {
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getVideo(citation.video_id)
      .then((video) => {
        if (alive) {
          setOriginalUrl(video.original_url);
        }
      })
      .catch(() => {
        // 拿不到原视频链接时仍保留站内跳转。
      });
    return () => {
      alive = false;
    };
  }, [citation.video_id]);

  const seconds = Math.floor(citation.start_seconds);
  const kbList = (citation.kb_ids ?? (citation.kb_id ? [citation.kb_id] : [])).filter(
    (id) => kbNames?.[id],
  );

  return (
    <li
      className={`evidence-item${active ? " is-active" : ""}`}
      id={`evidence-${citation.segment_id}`}
    >
      <button
        type="button"
        className="evidence-item-main"
        onClick={() => onSelect?.(citation)}
      >
        <span className="evidence-item-head">
          <span className="evidence-id mono">{evidenceId(citation.index)}</span>
          <span className="evidence-origin">第 {turnIndex} 轮回答</span>
          <span className="spacer" />
          {kbList.map((id) => (
            <span className="badge is-idle" key={id}>
              {kbNames?.[id]}
            </span>
          ))}
        </span>
        <span className="evidence-title">{citation.video_title}</span>
        <span className="evidence-meta mono">
          P{citation.part_key} · {formatRange(citation.start_seconds, citation.end_seconds)}
          <span className="evidence-segment"> · {citation.segment_id.slice(0, 8)}</span>
        </span>
        <span className="evidence-quote">{citation.text}</span>
      </button>
      <div className="evidence-actions">
        <Link
          className="evidence-chip"
          to={`/videos/${citation.video_id}?t=${seconds}`}
        >
          <ExternalIcon />
          打开这一段
        </Link>
        {originalUrl && (
          <a
            className="evidence-chip"
            href={originalUrlAt(originalUrl, citation.start_seconds)}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalIcon />
            在 B 站打开
          </a>
        )}
      </div>
    </li>
  );
}

/** 回答右侧的证据栏：编号、来源轮次、视频时间与原文都可核对。 */
export function EvidenceRail({
  citations,
  turnIndex,
  kbNames,
  activeSegmentId,
  emptyText,
  onSelect,
}: EvidenceRailProps) {
  const ordered = [...citations].sort((left, right) => left.index - right.index);
  return (
    <aside
      className="evidence-rail"
      aria-label="证据与字幕溯源"
      tabIndex={-1}
    >
      <header className="evidence-rail-head">
        <span className="evidence-rail-title">证据 / 字幕溯源</span>
        <span className="evidence-count mono">{citations.length}</span>
      </header>
      {citations.length === 0 ? (
        <p className="inline-note">
          {emptyText ??
            "提问后，回答引用的字幕会显示在这里。"}
        </p>
      ) : (
        <ol className="evidence-list">
          {ordered.map((citation) => (
            <EvidenceItem
              key={citation.segment_id}
              citation={citation}
              turnIndex={turnIndex}
              kbNames={kbNames}
              active={activeSegmentId === citation.segment_id}
              onSelect={onSelect}
            />
          ))}
        </ol>
      )}
      {citations.length > 0 && (
        <p className="evidence-rail-note">
          引用来自当次字幕证据包，未通过校验的引用不会出现在这里。
        </p>
      )}
    </aside>
  );
}