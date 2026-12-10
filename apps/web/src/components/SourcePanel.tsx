import { useEffect, useState } from "react";

import type { QaCitation } from "@knowflow/contracts";

import { getVideo } from "../api";
import { ExternalIcon } from "./icons";
import { formatRange, originalUrlAt } from "../lib/format";
import { Link } from "../router";

interface SourcePanelProps {
  citation: QaCitation;
}

/** 证据栏里的一条引用：视频、分 P、时间、原文，以及两个回跳入口。 */
export function SourcePanel({ citation }: SourcePanelProps) {
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getVideo(citation.video_id)
      .then((video) => {
        if (active) {
          setOriginalUrl(video.original_url);
        }
      })
      .catch(() => {
        // 拿不到原视频链接时只保留站内跳转。
      });
    return () => {
      active = false;
    };
  }, [citation.video_id]);

  const seconds = Math.floor(citation.start_seconds);

  return (
    <article className="source">
      <p className="source-title">{citation.video_title}</p>
      <p className="source-meta">
        <span>第 {citation.part_key} P</span>
        <span className="mono">{formatRange(citation.start_seconds, citation.end_seconds)}</span>
      </p>
      <p className="source-text">{citation.text}</p>
      <div className="row-wrap">
        <Link className="evidence-chip" to={`/videos/${citation.video_id}?t=${seconds}`}>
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
    </article>
  );
}
