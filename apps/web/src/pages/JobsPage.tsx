import { useCallback, useEffect, useMemo, useState } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { createAnalysis, listVideos } from "../api";
import { ErrorBar } from "../components/Bars";
import { RefreshIcon } from "../components/icons";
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

function statusLabel(video: VideoListItem): string {
  switch (video.analysis_status) {
    case "succeeded":
      return "已完成";
    case "failed":
      return "失败";
    case "processing": {
      const progress = video.active_job?.progress;
      return typeof progress === "number" ? `解析中 ${Math.round(progress * 100)}%` : "解析中";
    }
    case "queued":
      return "排队中";
    default:
      return video.subtitle_status === "ready" && video.segment_count > 0 ? "待解析" : "无字幕";
  }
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
        <div className="metrics" role="group" aria-label="队列概览">
          {groups.map((group) => (
            <div className="metric" key={group.id}>
              <span className="metric-value">{group.items.length}</span>
              <span className="metric-label">{group.label}</span>
            </div>
          ))}
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {videos === null && <p className="inline-note">正在读取队列…</p>}

      {videos !== null && videos.length === 0 && (
        <div className="empty">
          <h2>队列是空的</h2>
          <p>在 B 站视频页用插件保存字幕后，视频会出现在这里。</p>
        </div>
      )}

      {groups.map((group) =>
        group.items.length === 0 ? null : (
          <section className="block" key={group.id}>
            <div className="block-head">
              <h2 className="h2">{group.label}</h2>
              <span className="block-count">{group.items.length} 个</span>
            </div>
            <div className="vlist">
              {group.items.map((video) => {
                const canStart =
                  video.subtitle_status === "ready" &&
                  video.segment_count > 0 &&
                  (video.analysis_status === "none" || video.analysis_status === "failed");
                const progress =
                  video.analysis_status === "processing" &&
                  typeof video.active_job?.progress === "number"
                    ? video.active_job.progress
                    : null;
                return (
                  <div className="vrow" key={video.id}>
                    <div className="vrow-main">
                      <div className="vrow-title-row">
                        <h3 className="vrow-title">
                          <Link to={`/videos/${video.id}`}>{video.title}</Link>
                        </h3>
                        <span
                          className={`badge ${
                            video.analysis_status === "succeeded"
                              ? "is-ok"
                              : video.analysis_status === "failed"
                                ? "is-error"
                                : video.analysis_status === "queued" ||
                                    video.analysis_status === "processing"
                                  ? "is-processing"
                                  : "is-idle"
                          }`}
                        >
                          {statusLabel(video)}
                        </span>
                      </div>
                      <div className="vrow-meta">
                        <span>{partLabel(video.part_number)}</span>
                        <span>
                          {video.segment_count > 0
                            ? `${video.segment_count} 段字幕`
                            : "尚无字幕"}
                        </span>
                      </div>
                      {video.analysis_status === "failed" && video.last_error && (
                        <p className="vrow-error">
                          {video.last_error.code} · {video.last_error.message}
                        </p>
                      )}
                    </div>

                    <div className="vrow-side">
                      {progress !== null && (
                        <div className="vrow-progress progress" aria-hidden="true">
                          <span style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
                        </div>
                      )}
                      {canStart ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void start(video)}
                          disabled={busyId === video.id}
                        >
                          {busyId === video.id
                            ? "正在创建"
                            : video.analysis_status === "failed"
                              ? "重试"
                              : "开始解析"}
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
                  </div>
                );
              })}
            </div>
          </section>
        ),
      )}
    </div>
  );
}
