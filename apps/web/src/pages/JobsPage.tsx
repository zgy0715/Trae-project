import { useCallback, useEffect, useMemo, useState } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { createAnalysis, listVideos } from "../api";
import { ErrorBar } from "../components/Bars";
import { RefreshIcon } from "../components/icons";
import { BoardSkeleton } from "../components/Skeleton";
import { errorMessage, newIdempotencyKey, partLabel } from "../lib/format";
import { useVisibleInterval } from "../lib/use-visible-interval";
import { Link, navigate } from "../router";

const GROUPS: { id: string; label: string; match: (v: VideoListItem) => boolean }[] = [
  {
    id: "running",
    label: "进行中",
    match: (v) => v.analysis_status === "queued" || v.analysis_status === "processing",
  },
  { id: "failed", label: "失败", match: (v) => v.analysis_status === "failed" },
  { id: "idle", label: "待解析", match: (v) => v.analysis_status === "none" },
  {
    id: "done",
    label: "已完成",
    match: (v) => v.analysis_status === "succeeded",
  },
];

interface CardProps {
  video: VideoListItem;
  busy: boolean;
  onStart: (video: VideoListItem) => void;
}

function BoardCard({ video, busy, onStart }: CardProps) {
  const canStart =
    video.subtitle_status === "ready" &&
    video.segment_count > 0 &&
    (video.analysis_status === "none" || video.analysis_status === "failed");
  const progress =
    video.analysis_status === "processing" && typeof video.active_job?.progress === "number"
      ? video.active_job.progress
      : null;

  return (
    <article className="board-card">
      <Link className="board-card-title" to={`/videos/${video.id}`}>
        {video.title}
      </Link>
      <div className="board-card-meta">
        <span>{partLabel(video.part_number)}</span>
        <span>{video.segment_count > 0 ? `${video.segment_count} 段字幕` : "尚无字幕"}</span>
      </div>
      {video.analysis_status === "succeeded" && video.failed_job_count > 0 && (
        <p className="board-card-error" style={{ color: "var(--warn)" }}>
          曾有 {video.failed_job_count} 次失败
        </p>
      )}
      {video.analysis_status === "failed" && video.last_error && (
        <p className="board-card-error">
          {video.last_error.code} · {video.last_error.message}
        </p>
      )}
      {progress !== null && (
        <div className="progress board-card-progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
        </div>
      )}
      <div className="board-card-foot">
        {canStart ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onStart(video)}
            disabled={busy}
          >
            {busy ? "正在创建" : video.analysis_status === "failed" ? "重试" : "开始解析"}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => navigate(`/videos/${video.id}`)}
          >
            查看
          </button>
        )}
      </div>
    </article>
  );
}

export function JobsPage() {
  const [videos, setVideos] = useState<VideoListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await listVideos({ limit: 100 });
      setVideos(list.items);
    } catch (caught) {
      setVideos([]);
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hasActive = (videos ?? []).some((video) => video.active_job !== null);
  useVisibleInterval(() => void load(), 2500, hasActive);

  const start = async (video: VideoListItem) => {
    setBusyId(video.id);
    setError(null);
    try {
      await createAnalysis(video.id, newIdempotencyKey("web"));
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  };

  const groups = useMemo(
    () =>
      GROUPS.map((group) => ({
        ...group,
        items: (videos ?? []).filter(group.match),
      })),
    [videos],
  );

  return (
    <div>
      <header className="page-head">
        <div className="page-head-row">
          <h1 className="h1">解析队列</h1>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>
            <RefreshIcon />
            刷新
          </button>
        </div>
        <p className="lede">
          所有视频的解析状态都在这里。失败可以重试，进行中的会自己更新进度。
        </p>
      </header>

      {videos !== null && videos.length > 0 && (
        <p className="stat-strip" aria-label="队列概览">
          {groups.map((group) => (
            <span key={group.id}>
              <b>{group.items.length}</b> {group.label}
            </span>
          ))}
        </p>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {videos === null && <BoardSkeleton />}

      {videos !== null && videos.length === 0 && (
        <div className="empty">
          <h2>队列是空的</h2>
          <p>在 B 站视频页用插件保存字幕后，视频会出现在这里。</p>
        </div>
      )}

      {videos !== null && videos.length > 0 && (
        <div className="board">
          {groups.map((group) => (
            <section className="board-col" key={group.id} aria-labelledby={`board-${group.id}`}>
              <header className="board-head">
                <span className={`board-dot is-${group.id}`} aria-hidden="true" />
                <span className="board-title" id={`board-${group.id}`}>
                  {group.label}
                </span>
                <span className="board-count">{group.items.length}</span>
              </header>
              <div className="board-list">
                {group.items.length === 0 ? (
                  <p className="board-empty">暂无</p>
                ) : (
                  group.items.map((video) => (
                    <BoardCard
                      key={video.id}
                      video={video}
                      busy={busyId === video.id}
                      onStart={(item) => void start(item)}
                    />
                  ))
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
