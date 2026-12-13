import { useRef } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { coverStyle } from "../lib/cover";
import { formatClock, partLabel } from "../lib/format";
import { Link } from "../router";
import { MediaMenu } from "./MediaMenu";

function statusOf(video: VideoListItem): { label: string; tone: string } {
  switch (video.analysis_status) {
    case "succeeded":
      return { label: "已解析", tone: "is-ok" };
    case "failed":
      return { label: "失败", tone: "is-error" };
    case "processing": {
      const progress = video.active_job?.progress;
      return {
        label: typeof progress === "number" ? `解析中 ${Math.round(progress * 100)}%` : "解析中",
        tone: "is-processing",
      };
    }
    case "queued":
      return { label: "排队中", tone: "is-processing" };
    default:
      return video.subtitle_status === "ready" && video.segment_count > 0
        ? { label: "待解析", tone: "is-idle" }
        : { label: "无字幕", tone: "is-idle" };
  }
}

function formatUpdated(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return date.toLocaleString("zh-CN", {
    hour12: false,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface LibraryVideoCardProps {
  video: VideoListItem;
  busy: boolean;
  menuOpen: boolean;
  selectable?: boolean;
  selected?: boolean;
  onSelect?: (selected: boolean) => void;
  onStart: (video: VideoListItem) => void;
  onMenu: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

export function LibraryVideoCard({
  video,
  busy,
  menuOpen,
  selectable = false,
  selected = false,
  onSelect,
  onStart,
  onMenu,
  onArchive,
  onRestore,
  onDelete,
}: LibraryVideoCardProps) {
  const status = statusOf(video);
  const archived = Boolean(video.archived_at);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const canAnalyze = video.subtitle_status === "ready" && video.segment_count > 0;
  const progress =
    video.analysis_status === "processing" && typeof video.active_job?.progress === "number"
      ? video.active_job.progress
      : null;
  const startable =
    canAnalyze &&
    !video.active_job &&
    video.analysis_status !== "succeeded" &&
    video.analysis_status !== "queued" &&
    video.analysis_status !== "processing";
  const headline =
    video.quick_summary?.headline ??
    (canAnalyze ? "还没有解析，打开后可以直接开始。" : "先在 B 站视频页用插件保存字幕。");

  return (
    <article
      className={[
        "media-card",
        startable ? "has-action" : "",
        archived ? "is-archived" : "",
        selected ? "is-selected" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={coverStyle(video.id)}
    >
      <Link className="media-main" to={`/videos/${video.id}`}>
        <div className="media-poster">
          <span className="media-poster-title">{video.title}</span>
          <span className={`media-state ${status.tone}`}>{status.label}</span>
          {progress !== null && (
            <span className="media-progress" aria-hidden="true">
              <span style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
            </span>
          )}
        </div>
        <div className="media-body">
          <p className="media-head">{headline}</p>
          <div className="media-meta">
            <span>{partLabel(video.part_number)}</span>
            {video.duration_seconds ? <span>{formatClock(video.duration_seconds)}</span> : null}
            <span>{video.segment_count > 0 ? `${video.segment_count} 段字幕` : "尚无字幕"}</span>
            {video.kb_names && video.kb_names.length > 0 && (
              <span title={video.kb_names.join("、")}>
                {video.kb_names.slice(0, 2).join(" · ")}
                {video.kb_names.length > 2 ? ` +${video.kb_names.length - 2}` : ""}
              </span>
            )}
            {archived && <span className="media-archived">已归档</span>}
            <span>更新于 {formatUpdated(video.updated_at)}</span>
          </div>
        </div>
      </Link>

      {selectable && (
        <label className="media-select">
          <input
            type="checkbox"
            checked={selected}
            onChange={(event) => onSelect?.(event.currentTarget.checked)}
            aria-label={`选择《${video.title}》`}
          />
        </label>
      )}

      {!selectable && (
        <>
          <div
            className="media-actions bento-actions"
            data-open={menuOpen}
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              ref={menuButtonRef}
              type="button"
              className="bento-menu-btn"
              aria-label={`${video.title} 的操作`}
              aria-expanded={menuOpen}
              onClick={onMenu}
              disabled={busy}
            >
              ⋯
            </button>
          </div>
          <MediaMenu
            anchor={menuButtonRef}
            open={menuOpen}
            archived={archived}
            busy={busy}
            onArchive={onArchive}
            onRestore={onRestore}
            onDelete={onDelete}
            onClose={onMenu}
          />
        </>
      )}

      {startable && !selectable && (
        <button
          type="button"
          className="btn btn-ghost btn-sm media-action"
          onClick={() => onStart(video)}
          disabled={busy}
        >
          {busy ? "正在创建" : video.analysis_status === "failed" ? "重试解析" : "开始解析"}
        </button>
      )}
    </article>
  );
}