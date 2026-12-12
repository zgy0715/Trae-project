import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { createAnalysis, listVideos } from "../api";
import { ErrorBar } from "../components/Bars";
import { Pagination } from "../components/Pagination";
import { RefreshIcon } from "../components/icons";
import { errorMessage, newIdempotencyKey, partLabel } from "../lib/format";
import { useVisibleInterval } from "../lib/use-visible-interval";
import { Link, navigate } from "../router";

import "../styles/jobs.css";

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
  index: number;
  busy: boolean;
  onStart: (video: VideoListItem) => void;
}

function JobCard({ video, index, busy, onStart }: CardProps) {
  const canStart =
    video.subtitle_status === "ready" &&
    video.segment_count > 0 &&
    (video.analysis_status === "none" || video.analysis_status === "failed");
  const progress =
    video.analysis_status === "processing" && typeof video.active_job?.progress === "number"
      ? video.active_job.progress
      : null;
  const style = { "--i": Math.min(index, 6) } as CSSProperties;

  return (
    <article className="job-card" style={style}>
      <Link className="job-card-title" to={`/videos/${video.id}`}>
        {video.title}
      </Link>
      <div className="job-card-meta">
        <span>{partLabel(video.part_number)}</span>
        <span>{video.segment_count > 0 ? `${video.segment_count} 段字幕` : "尚无字幕"}</span>
      </div>

      {video.analysis_status === "succeeded" && video.failed_job_count > 0 && (
        <p className="job-card-history">曾有 {video.failed_job_count} 次失败</p>
      )}

      {video.analysis_status === "failed" && video.last_error && (
        <details className="job-card-error">
          <summary>失败原因</summary>
          <p>
            {video.last_error.code} · {video.last_error.message}
          </p>
        </details>
      )}

      {progress !== null && (
        <div className="progress job-card-progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
        </div>
      )}

      {video.analysis_status === "queued" && video.active_job?.queue_diagnosis && (
        <p
          className={`job-card-hint${
            video.active_job.queue_diagnosis.worker_online ? "" : " is-offline"
          }`}
        >
          {video.active_job.queue_diagnosis.message}
        </p>
      )}

      <div className="job-card-foot">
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

function JobsSkeleton() {
  return (
    <div aria-busy="true">
      <div className="jobs-board">
        {[0, 1, 2].map((column) => (
          <section className="jobs-col" key={column}>
            <header className="jobs-col-head">
              <span className="jobs-col-dot" aria-hidden="true" />
              <span className="skeleton" style={{ width: "3.5rem", height: "0.7rem" }} />
            </header>
            <div className="jobs-col-body">
              {[0, 1].map((card) => (
                <div className="skeleton jobs-skeleton-card" key={card} />
              ))}
            </div>
          </section>
        ))}
      </div>
      <section className="jobs-done">
        <header className="jobs-col-head">
          <span className="jobs-col-dot" aria-hidden="true" />
          <span className="skeleton" style={{ width: "3.5rem", height: "0.7rem" }} />
        </header>
        <div className="jobs-done-grid">
          {[0, 1, 2].map((card) => (
            <div className="skeleton jobs-skeleton-card" key={card} />
          ))}
        </div>
      </section>
    </div>
  );
}

export function JobsPage() {
  const [videos, setVideos] = useState<VideoListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const [offsets, setOffsets] = useState<Record<string, number>>({});
  const [totals, setTotals] = useState<Record<string, number>>({});
  const sequence = useRef(0);
  const PAGE_SIZE = 12;
  const load = useCallback(async () => {
    const requestId = ++sequence.current;
    try {
      const pages = await Promise.all(GROUPS.map((group) =>
        listVideos({ limit: PAGE_SIZE, offset: offsets[group.id] ?? 0, filter: group.id })));
      if (requestId !== sequence.current) return;
      setVideos(pages.flatMap((page) => page.items));
      setTotals(Object.fromEntries(GROUPS.map((group, index) => [group.id, pages[index]?.total ?? 0])));
      setError(null);
    } catch (caught) {
      if (requestId !== sequence.current) return;
      setVideos((current) => current ?? []);
      setError(errorMessage(caught));
    }
  }, [offsets]);

  useEffect(() => {
    void load();
    return () => { sequence.current += 1; };
  }, [load]);

  const hasActive = (totals.running ?? 0) > 0;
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

  const visibleGroups = statusFilter === "all" ? groups : groups.filter((g) => g.id === statusFilter);
  const filtered = statusFilter !== "all";
  const activeGroups = visibleGroups.filter((group) => group.id !== "done");
  const doneGroup = visibleGroups.find((group) => group.id === "done");
  const showActiveBoard = activeGroups.some(
    (group) => group.items.length > 0 || statusFilter === group.id,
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
        <div className="jobs-stats" role="tablist" aria-label="按解析状态筛选">
          {groups.map((group) => {
            const active = statusFilter === group.id;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`jobs-stat is-${group.id}${active ? " is-active" : ""}`}
                onClick={() => setStatusFilter(active ? "all" : group.id)}
              >
                <span className="jobs-stat-dot" aria-hidden="true" />
                <b>{totals[group.id] ?? 0}</b>
                {group.label}
              </button>
            );
          })}
          {filtered && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setStatusFilter("all")}
            >
              显示全部
            </button>
          )}
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {videos === null && <JobsSkeleton />}

      {videos !== null && videos.length === 0 && (
        <div className="empty">
          <h2>队列是空的</h2>
          <p>在 B 站视频页用插件保存字幕后，视频会出现在这里。</p>
        </div>
      )}

      {videos !== null && videos.length > 0 && showActiveBoard && (
        <div className={`jobs-board${filtered ? " is-focused" : ""}`}>
          {activeGroups.map((group) => (
            <section
              className={`jobs-col is-${group.id}`}
              key={group.id}
              aria-labelledby={`jobs-col-${group.id}`}
            >
              <header className="jobs-col-head">
                <span className="jobs-col-dot" aria-hidden="true" />
                <span className="jobs-col-title" id={`jobs-col-${group.id}`}>
                  {group.label}
                </span>
                <span className="jobs-col-count">{totals[group.id] ?? 0}</span>
              </header>
              <div className="jobs-col-body">
                {group.items.length === 0 ? (
                  <p className="jobs-empty">暂无{group.label}的视频</p>
                ) : (
                  group.items.map((video, index) => (
                    <JobCard
                      key={video.id}
                      video={video}
                      index={index}
                      busy={busyId === video.id}
                      onStart={(item) => void start(item)}
                    />
                  ))
                )}
              </div>
              <Pagination total={totals[group.id] ?? 0} offset={offsets[group.id] ?? 0}
                limit={PAGE_SIZE} onChange={(offset) => setOffsets((current) => ({ ...current, [group.id]: offset }))} />
            </section>
          ))}
        </div>
      )}

      {videos !== null && videos.length > 0 && doneGroup && (
        <section
          className="jobs-done"
          aria-labelledby="jobs-done-title"
        >
          <header className="jobs-col-head jobs-done-head">
            <span className="jobs-col-dot" aria-hidden="true" />
            <span className="jobs-col-title" id="jobs-done-title">
              {doneGroup.label}
            </span>
            <span className="jobs-col-count">{totals.done ?? 0}</span>
          </header>
          <div className="jobs-done-grid">
            {doneGroup.items.length === 0 ? (
              <p className="jobs-empty">暂无已完成的视频</p>
            ) : (
              doneGroup.items.map((video, index) => (
                <JobCard
                  key={video.id}
                  video={video}
                  index={index}
                  busy={busyId === video.id}
                  onStart={(item) => void start(item)}
                />
              ))
            )}
          </div>
          <Pagination total={totals.done ?? 0} offset={offsets.done ?? 0}
            limit={PAGE_SIZE} onChange={(offset) => setOffsets((current) => ({ ...current, done: offset }))} />
        </section>
      )}
    </div>
  );
}
