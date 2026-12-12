import { useEffect, useState } from "react";

import type { VideoListItem } from "@knowflow/contracts";

import { createAnalysis, listVideos } from "../api";
import { ErrorBar } from "../components/Bars";
import { EmptyState } from "../components/EmptyState";
import { SearchIcon } from "../components/icons";
import { PosterGridSkeleton } from "../components/Skeleton";
import { Pagination } from "../components/Pagination";
import { ImportVideosDialog } from "../components/ImportVideosDialog";
import { coverStyle } from "../lib/cover";
import { errorMessage, formatClock, newIdempotencyKey, partLabel } from "../lib/format";
import { useCatalogPage } from "../lib/use-catalog-page";
import { useVisibleInterval } from "../lib/use-visible-interval";
import { Link, navigate } from "../router";

type Filter = "all" | "done" | "running" | "failed" | "no_subtitle" | "watchlist";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "watchlist", label: "待看" },
  { id: "done", label: "已解析" },
  { id: "running", label: "进行中" },
  { id: "failed", label: "失败" },
  { id: "no_subtitle", label: "无字幕" },
];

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

interface CardProps {
  video: VideoListItem;
  busy: boolean;
  onStart: (video: VideoListItem) => void;
}

function VideoCard({ video, busy, onStart }: CardProps) {
  const status = statusOf(video);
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
      className={startable ? "media-card has-action" : "media-card"}
      style={coverStyle(video.id)}
    >
      <Link className="media-main" to={`/videos/${video.id}`}>
        <div className="media-poster">
          <span className="media-poster-title">{video.title}</span>
          <span className={`media-state ${status.tone}`}>{status.label}</span>
          {video.duration_seconds ? (
            <span className="media-duration">{formatClock(video.duration_seconds)}</span>
          ) : null}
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
            <span>{video.segment_count > 0 ? `${video.segment_count} 段字幕` : "尚无字幕"}</span>
            <span>更新于 {formatUpdated(video.updated_at)}</span>
          </div>
        </div>
      </Link>

      {startable && (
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

export function LibraryPage() {
  const [importOpen, setImportOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get("q");
    return raw ?? "";
  });
  const [debouncedQuery, setDebouncedQuery] = useState(query.trim());
  const [filter, setFilter] = useState<Filter>(() =>
    new URLSearchParams(window.location.search).get("filter") === "watchlist"
      ? "watchlist"
      : "all",
  );
  const [offset, setOffset] = useState(0);
  const PAGE_SIZE = 24;
  useEffect(() => {
    if (query.trim() === debouncedQuery) return;
    const timer = window.setTimeout(() => { setDebouncedQuery(query.trim()); setOffset(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);
  const catalog = useCatalogPage(JSON.stringify([debouncedQuery, filter, offset]), (signal) =>
    listVideos({ limit: PAGE_SIZE, offset, q: debouncedQuery, filter }, signal), "library");
  const queryPending = query.trim() !== debouncedQuery;
  const videos = queryPending ? null : catalog.data?.items ?? null;
  const total = catalog.data?.total ?? 0;
  useEffect(() => {
    if (catalog.data && offset > 0 && offset >= catalog.data.total) {
      setOffset(Math.max(0, Math.ceil(catalog.data.total / PAGE_SIZE) - 1) * PAGE_SIZE);
    }
  }, [catalog.data, offset]);
  const serverCounts = catalog.data?.counts ?? {};
  const hasActiveJob = !queryPending && (videos ?? []).some((video) => video.active_job !== null);
  useVisibleInterval(catalog.refresh, 2500, hasActiveJob);
  const refresh = catalog.refresh;

  const handleStart = async (video: VideoListItem) => {
    setBusyId(video.id);
    setError(null);
    try {
      await createAnalysis(video.id, newIdempotencyKey("web"));
      navigate(`/videos/${video.id}`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  };

  const all = videos ?? [];
  const visible = all;
  const stats = { total: serverCounts.all ?? total, done: serverCounts.done ?? 0 };
  const counts = serverCounts;

  const searching = debouncedQuery.length > 0;

  return (
    <div>
      <header className="page-head">
        <div className="page-head-row">
          <h1 className="h1">视频库</h1>
          <button type="button" className="btn btn-sm" onClick={() => setImportOpen(true)}>+ 添加视频</button>
          <label className="search" style={{ width: "min(22rem, 100%)" }}>
            <SearchIcon />
            <span className="sr-only">搜索视频</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              maxLength={200}
              placeholder="搜索视频标题"
              autoComplete="off"
            />
          </label>
        </div>
        <p className="lede">
          插件保存过的视频都在这里。解析结果带字幕证据，随时能回到原视频的那一句。
        </p>
      </header>

      {videos !== null && (serverCounts.all ?? 0) > 0 && (
        <p className="stat-strip" aria-label="视频库概览">
          <span>
            <b>{stats.total}</b> 个视频
          </span>
          <span>
            <b>{stats.done}</b> 已解析
          </span>
          <span>
            <b>{serverCounts.running ?? 0}</b> 正在整理
          </span>
          <span>
            <b>{serverCounts.watchlist ?? 0}</b> 个待看
          </span>
        </p>
      )}

      {(videos !== null || filter !== "all") && (
        <div className="filter-bar">
          <div className="segmented" role="tablist" aria-label="按状态筛选">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                className={filter === item.id ? "is-active" : undefined}
                onClick={() => { setFilter(item.id); setOffset(0); }}
              >
                {item.label}
                <span className="n">{counts[item.id] ?? "—"}</span>
              </button>
            ))}
          </div>
          <span className="spacer" />
          <span className="inline-note">
            显示 {visible.length} / {total}
          </span>
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {(queryPending || catalog.loading) && <PosterGridSkeleton />}
      {!queryPending && catalog.error && <EmptyState
        title={catalog.data ? "更新暂时失败，仍显示上次结果" : "暂时没能加载视频"}
        body={catalog.error}
        actions={<button type="button" className="btn btn-ghost" onClick={catalog.reload}>重新加载</button>} />}

      {!catalog.error && videos !== null && all.length === 0 && (
        <div className="empty">
          <h2>{searching ? "没有匹配的视频" : filter !== "all" ? "这个筛选下没有视频" : "视频库还是空的"}</h2>
          <p>
            {searching
              ? "换个关键词试试，或清空搜索查看全部视频。"
              : filter !== "all" ? "切换到全部视频，或试试其他筛选。" : "在 B 站视频页用插件保存字幕后，视频会自动出现在这里。"}
          </p>
          {searching && (
            <button type="button" className="btn btn-ghost" onClick={() => setQuery("")}>
              清空搜索
            </button>
          )}
          {filter !== "all" && <button type="button" className="btn btn-ghost"
            onClick={() => { setFilter("all"); setOffset(0); }}>查看全部</button>}
        </div>
      )}

      {videos !== null && visible.length > 0 && (
        <div className="media-grid">
          {visible.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              busy={busyId === video.id}
              onStart={(item) => void handleStart(item)}
            />
          ))}
        </div>
      )}
      <Pagination total={total} offset={offset} limit={PAGE_SIZE} busy={catalog.pending || queryPending} onChange={setOffset} />
      <ImportVideosDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={() => refresh(true)} />
    </div>
  );
}
