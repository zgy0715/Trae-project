import { useEffect, useRef, useState } from "react";

import type { KnowledgeBaseSummary, VideoListItem } from "@knowflow/contracts";

import {
  createAnalysis,
  deleteVideo,
  listKnowledgeBases,
  listVideos,
  patchVideo,
} from "../api";
import { ErrorBar } from "../components/Bars";
import { EmptyState } from "../components/EmptyState";
import { LibraryFilters } from "../components/LibraryFilters";
import { MediaMenu } from "../components/MediaMenu";
import { VideoDeleteDialog } from "../components/VideoDeleteDialog";
import { SearchIcon } from "../components/icons";
import { PosterGridSkeleton } from "../components/Skeleton";
import { Pagination } from "../components/Pagination";
import { ImportVideosDialog } from "../components/ImportVideosDialog";
import { coverStyle } from "../lib/cover";
import { errorMessage, formatClock, newIdempotencyKey, partLabel } from "../lib/format";
import { useCatalogPage } from "../lib/use-catalog-page";
import { useVisibleInterval } from "../lib/use-visible-interval";
import { Link, navigate } from "../router";

type Filter = "all" | "done" | "running" | "failed" | "no_subtitle" | "watchlist" | "archived";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "done", label: "已解析" },
  { id: "running", label: "进行中" },
  { id: "failed", label: "失败" },
  { id: "no_subtitle", label: "无字幕" },
  { id: "archived", label: "已归档" },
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
  menuOpen: boolean;
  onStart: (video: VideoListItem) => void;
  onMenu: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

function VideoCard({
  video,
  busy,
  menuOpen,
  onStart,
  onMenu,
  onArchive,
  onRestore,
  onDelete,
}: CardProps) {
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
  const [menuId, setMenuId] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<VideoListItem | null>(null);
  const [undoNotice, setUndoNotice] = useState<{
    video: VideoListItem;
    previousArchived: boolean;
  } | null>(null);
  const undoNoticeTimer = useRef<number | null>(null);
  const [query, setQuery] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get("q");
    return raw ?? "";
  });
  const [debouncedQuery, setDebouncedQuery] = useState(query.trim());
  const [filter, setFilter] = useState<Filter>(() => {
    const raw = new URLSearchParams(window.location.search).get("filter");
    return FILTERS.some((item) => item.id === raw) || raw === "watchlist"
      ? (raw as Filter)
      : "all";
  });
  const [sort, setSort] = useState<"created" | "title">(() =>
    new URLSearchParams(window.location.search).get("sort") === "title"
      ? "title"
      : "created",
  );
  const [kbFilter, setKbFilter] = useState(
    () => new URLSearchParams(window.location.search).get("kb") ?? "",
  );
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[] | null>(null);

  useEffect(() => {
    let active = true;
    listKnowledgeBases()
      .then((data) => {
        if (active) setKbs(data.items);
      })
      .catch(() => {
        if (active) setKbs([]);
      });
    return () => {
      active = false;
    };
  }, []);
  const [offset, setOffset] = useState(0);
  const PAGE_SIZE = 24;
  useEffect(() => {
    if (query.trim() === debouncedQuery) return;
    const timer = window.setTimeout(() => { setDebouncedQuery(query.trim()); setOffset(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);
  const catalog = useCatalogPage(
    JSON.stringify([debouncedQuery, filter, offset, sort, kbFilter]),
    (signal) =>
      listVideos(
        {
          limit: PAGE_SIZE,
          offset,
          q: debouncedQuery,
          filter,
          sort,
          kbId: kbFilter || undefined,
        },
        signal,
      ),
    "library",
  );
  const queryPending = query.trim() !== debouncedQuery;
  const videos = queryPending ? null : catalog.data?.items ?? null;
  const total = catalog.data?.total ?? 0;
  useEffect(() => {
    if (catalog.data && offset > 0 && offset >= catalog.data.total) {
      setOffset(Math.max(0, Math.ceil(catalog.data.total / PAGE_SIZE) - 1) * PAGE_SIZE);
    }
  }, [catalog.data, offset]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (debouncedQuery) params.set("q", debouncedQuery);
    else params.delete("q");
    if (filter !== "all") params.set("filter", filter);
    else params.delete("filter");
    if (sort !== "created") params.set("sort", sort);
    else params.delete("sort");
    if (kbFilter) params.set("kb", kbFilter);
    else params.delete("kb");
    const search = params.toString();
    const next = `/videos${search ? `?${search}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== next) {
      window.history.replaceState(null, "", next);
    }
  }, [debouncedQuery, filter, kbFilter, sort]);

  const serverCounts = catalog.data?.counts ?? {};
  const hasActiveJob = !queryPending && (videos ?? []).some((video) => video.active_job !== null);
  useVisibleInterval(catalog.refresh, 2500, hasActiveJob);
  const refresh = catalog.refresh;

  useEffect(() => {
    if (!menuId) {
      return;
    }
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".media-actions")) {
        setMenuId(null);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuId]);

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

  const handleArchive = async (video: VideoListItem, archived: boolean) => {
    setActionBusyId(video.id);
    setError(null);
    try {
      await patchVideo(video.id, archived);
      setMenuId(null);
      setUndoNotice({ video, previousArchived: !archived });
      if (undoNoticeTimer.current !== null) {
        window.clearTimeout(undoNoticeTimer.current);
      }
      undoNoticeTimer.current = window.setTimeout(() => setUndoNotice(null), 6000);
      catalog.refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleUndoArchive = async () => {
    if (!undoNotice) return;
    const { video, previousArchived } = undoNotice;
    setActionBusyId(video.id);
    setError(null);
    try {
      await patchVideo(video.id, previousArchived);
      setUndoNotice(null);
      catalog.refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setActionBusyId(null);
    }
  };

  useEffect(() => {
    return () => {
      if (undoNoticeTimer.current !== null) {
        window.clearTimeout(undoNoticeTimer.current);
      }
    };
  }, []);

  const handleDelete = async () => {
    if (!pendingDelete) {
      return;
    }
    setActionBusyId(pendingDelete.id);
    setError(null);
    try {
      await deleteVideo(pendingDelete.id);
      setPendingDelete(null);
      setMenuId(null);
      setUndoNotice(null);
      catalog.refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setActionBusyId(null);
    }
  };

  const all = videos ?? [];
  const visible = all;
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
            <b>{serverCounts.all ?? total}</b> 个视频
          </span>
          <span>
            <b>{serverCounts.done ?? 0}</b> 已解析
          </span>
          <span>
            <b>{serverCounts.running ?? 0}</b> 正在整理
          </span>
          <span>
            其中 <b>{serverCounts.watchlist ?? 0}</b> 个待看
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
                onClick={() => { setFilter(item.id); setOffset(0); setMenuId(null); }}
              >
                {item.label}
                <span className="n">{counts[item.id] ?? "—"}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`tag${filter === "watchlist" ? " is-active" : ""}`}
            aria-pressed={filter === "watchlist"}
            onClick={() => {
              setFilter((current) => (current === "watchlist" ? "all" : "watchlist"));
              setOffset(0);
              setMenuId(null);
            }}
          >
            稍后看 <span className="n">{counts.watchlist ?? 0}</span>
          </button>
          <LibraryFilters
            sort={sort}
            kbFilter={kbFilter}
            kbs={kbs}
            onSort={(value) => {
              setSort(value);
              setOffset(0);
            }}
            onKb={(value) => {
              setKbFilter(value);
              setOffset(0);
            }}
          />
          <span className="spacer" />
          <span className="inline-note">
            显示 {visible.length} / {total}
          </span>
        </div>
      )}

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {undoNotice && (
        <div className="banner" role="status" style={{ marginBottom: "1rem" }}>
          <span className="banner-text">
            {undoNotice.previousArchived
              ? `已恢复《${undoNotice.video.title}》到视频库。`
              : `已归档《${undoNotice.video.title}》，可在「已归档」里找回。`}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleUndoArchive()}
            disabled={actionBusyId === undoNotice.video.id}
          >
            撤销
          </button>
        </div>
      )}

      {(queryPending || catalog.loading) && <PosterGridSkeleton />}
      {!queryPending && catalog.error && <EmptyState
        title={catalog.data ? "更新暂时失败，仍显示上次结果" : "暂时没能加载视频"}
        body={catalog.error}
        actions={<button type="button" className="btn btn-ghost" onClick={catalog.reload}>重新加载</button>} />}

      {!catalog.error && videos !== null && all.length === 0 && (
        <div className="empty">
          <h2>
            {searching
              ? "没有匹配的视频"
              : filter === "archived"
                ? "还没有归档的视频"
                : filter !== "all"
                  ? "这个筛选下没有视频"
                  : "视频库还是空的"}
          </h2>
          <p>
            {searching
              ? "换个关键词试试，或清空搜索查看全部视频。"
              : filter === "archived"
                ? "归档会从默认列表隐藏视频，但保留字幕、分析和卡片；需要时在这里恢复。"
                : filter !== "all"
                  ? "切换到全部视频，或试试其他筛选。"
                  : "在 B 站视频页用插件保存字幕后，视频会自动出现在这里。"}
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
              busy={busyId === video.id || actionBusyId === video.id}
              menuOpen={menuId === video.id}
              onStart={(item) => void handleStart(item)}
              onMenu={() => setMenuId((current) => (current === video.id ? null : video.id))}
              onArchive={() => void handleArchive(video, true)}
              onRestore={() => void handleArchive(video, false)}
              onDelete={() => {
                setMenuId(null);
                setError(null);
                setPendingDelete(video);
              }}
            />
          ))}
        </div>
      )}
      <Pagination total={total} offset={offset} limit={PAGE_SIZE} busy={catalog.pending || queryPending} onChange={setOffset} />
      <ImportVideosDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={() => refresh(true)} />

      {pendingDelete && (
        <VideoDeleteDialog
          video={pendingDelete}
          duplicateCount={all.filter((video) => video.title === pendingDelete.title).length}
          error={error}
          busy={Boolean(actionBusyId)}
          onDismissError={() => setError(null)}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  );
}
