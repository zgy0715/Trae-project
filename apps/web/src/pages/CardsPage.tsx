import { useEffect, useMemo, useRef, useState } from "react";

import type { ContentKind, LearningCard, LearningVideo } from "@knowflow/contracts";

import { listCards, patchCard } from "../api";
import { ErrorBar } from "../components/Bars";
import { EmptyState } from "../components/EmptyState";
import { CardEditorDialog } from "../components/CardEditorDialog";
import { CardTile, type CardRow } from "../components/CardTile";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { Pagination } from "../components/Pagination";
import { CardGroupsSkeleton } from "../components/Skeleton";
import { SearchIcon } from "../components/icons";
import { CONTENT_KIND_LABELS, contentKindOf } from "../lib/content-kind";
import { errorMessage, partLabel } from "../lib/format";
import { Link } from "../router";
import { useCatalogPage } from "../lib/use-catalog-page";

// 首屏只渲染前 3 组、每组最多 6 张，把初始 DOM 压在 20 张卡片以内；
// 剩余视频组用「加载更多」逐批展开，避免一次渲染整库卡片。
const INITIAL_GROUPS = 3;
const GROUP_LIMIT = 6;

type CardsPageData = NonNullable<Awaited<ReturnType<typeof listCards>>>;

const KIND_OPTIONS: { value: "all" | "learning" | ContentKind; label: string }[] = [
  { value: "all", label: "全部内容" },
  { value: "learning", label: "只看学习" },
  { value: "game", label: "游戏" },
  { value: "food", label: "美食" },
  { value: "interview", label: "访谈" },
  { value: "other", label: "其他" },
];


export function CardsPage() {
  const initialParams = useRef(new URLSearchParams(window.location.search)).current;
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(() => initialParams.get("q") ?? "");
  const [selectedVideo, setSelectedVideo] = useState<string>(
    () => initialParams.get("video") ?? "all",
  );
  const [hidingId, setHidingId] = useState<string | null>(null);
  const activeChipRef = useRef<HTMLButtonElement | null>(null);
  const [hiddenNotice, setHiddenNotice] = useState<{ cardId: string; title: string } | null>(null);
  const hiddenNoticeTimer = useRef<number | null>(null);
  const [expandedCards, setExpandedCards] = useState<Set<string>>(() => new Set());
  const lastData = useRef<CardsPageData | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | "learning" | ContentKind>(() => {
    const raw = initialParams.get("kind");
    return KIND_OPTIONS.some((option) => option.value === raw)
      ? (raw as "all" | "learning" | ContentKind)
      : "all";
  });
  const [starredOnly, setStarredOnly] = useState(() => initialParams.get("starred") === "1");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [visibleGroups, setVisibleGroups] = useState(INITIAL_GROUPS);
  const [drawerCard, setDrawerCard] = useState<LearningCard | null>(null);
  const [drawerVideo, setDrawerVideo] = useState<LearningVideo | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CardRow | null>(null);

  const [offset, setOffset] = useState(0);
  const [debouncedQuery, setDebouncedQuery] = useState(() => query.trim());
  const starRequests = useRef(new Set<string>());
  const [starBusy, setStarBusy] = useState<Set<string>>(new Set());
  const PAGE_SIZE = 30;
  useEffect(() => {
    if (query.trim() === debouncedQuery) return;
    const timer = window.setTimeout(() => { setDebouncedQuery(query.trim()); setOffset(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);
  const catalog = useCatalogPage(JSON.stringify([debouncedQuery, starredOnly, selectedVideo, kindFilter, offset]), (signal) =>
    listCards({ limit: PAGE_SIZE, offset, q: debouncedQuery,
      starred: starredOnly, videoId: selectedVideo === "all" ? undefined : selectedVideo,
      kind: kindFilter === "all" ? undefined : kindFilter }, signal), "cards");
  const queryPending = query.trim() !== debouncedQuery;
  const hasFilter = Boolean(debouncedQuery || starredOnly || selectedVideo !== "all" || kindFilter !== "all");
  // 切换筛选时保留上一份结果，避免整页闪回骨架屏；新结果回来后替换。
  const page = catalog.data ?? lastData.current;
  const loading = queryPending || catalog.loading;
  const rows = queryPending ? null : page?.items ?? null;
  const total = page?.total ?? 0;
  useEffect(() => {
    if (catalog.data && offset > 0 && offset >= catalog.data.total) {
      setOffset(Math.max(0, Math.ceil(catalog.data.total / PAGE_SIZE) - 1) * PAGE_SIZE);
    }
  }, [catalog.data, offset]);
  const setRows = (transform: (rows: CardRow[]) => CardRow[]) =>
    catalog.update((current) => ({ ...current, items: transform(current.items) }));

  useEffect(() => {
    if (catalog.data) {
      lastData.current = catalog.data;
    }
  }, [catalog.data]);

  useEffect(() => {
    activeChipRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [selectedVideo, page?.facets?.length]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (selectedVideo === "all") params.delete("video");
    else params.set("video", selectedVideo);
    if (debouncedQuery) params.set("q", debouncedQuery);
    else params.delete("q");
    if (kindFilter === "all") params.delete("kind");
    else params.set("kind", kindFilter);
    if (starredOnly) params.set("starred", "1");
    else params.delete("starred");
    const search = params.toString();
    const next = `/cards${search ? `?${search}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== next) {
      window.history.replaceState(null, "", next);
    }
  }, [debouncedQuery, kindFilter, selectedVideo, starredOnly]);

  // 换筛选条件后回到第一屏，避免「加载更多」的旧状态把首屏重新撑大。
  useEffect(() => {
    setVisibleGroups(INITIAL_GROUPS);
  }, [query, selectedVideo, kindFilter, starredOnly]);

  const toggleStar = async (row: CardRow) => {
    if (starRequests.current.has(row.card.id)) return;
    starRequests.current.add(row.card.id);
    setStarBusy(new Set(starRequests.current));
    setError(null);
    const next = !row.card.starred;
    const patch = (starred: boolean) => setRows((previous) => previous.map((item) =>
      item.card.id === row.card.id ? { ...item, card: { ...item.card, starred } } : item));
    patch(next);
    try {
      const updated = await patchCard(row.card.id, { starred: next });
      patch(updated.starred);
      catalog.refresh(true);
    } catch (caught) {
      patch(row.card.starred);
      setError(errorMessage(caught));
    } finally {
      starRequests.current.delete(row.card.id);
      setStarBusy(new Set(starRequests.current));
    }
  };

  const hideCard = async (row: CardRow) => {
    setHidingId(row.card.id);
    setError(null);
    try {
      await patchCard(row.card.id, { status: "hidden" });
      setRows((previous) => previous.filter((item) => item.card.id !== row.card.id));
      setHiddenNotice({
        cardId: row.card.id,
        title: row.card.user_title ?? row.card.title,
      });
      if (hiddenNoticeTimer.current !== null) {
        window.clearTimeout(hiddenNoticeTimer.current);
      }
      hiddenNoticeTimer.current = window.setTimeout(() => setHiddenNotice(null), 6000);
      catalog.refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setHidingId(null);
    }
  };

  const undoHide = async () => {
    if (!hiddenNotice) return;
    setError(null);
    try {
      await patchCard(hiddenNotice.cardId, { status: "published" });
      setHiddenNotice(null);
      catalog.refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  useEffect(() => {
    return () => {
      if (hiddenNoticeTimer.current !== null) {
        window.clearTimeout(hiddenNoticeTimer.current);
      }
    };
  }, []);

  const openEdit = (row: CardRow) => setEditing(row);
  // 接口会同时检索生成原文与个人改写；页面不能再按当前显示文字二次过滤。
  const filteredRows = rows ?? [];

  // 视频筛选来自服务端 facets（当前搜索条件下的全量来源视频），
  // 不能只从当前页 30 张卡片里推导，否则换视频要先回到「全部视频」翻页。
  const videoTabs = page?.facets ?? [];
  const facetTotal = videoTabs.reduce((sum, tab) => sum + tab.count, 0);

  // 同名分 P 在筛选条里只显示标题会无法区分，重复时补上「第 N P」。
  const duplicatedTitles = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tab of videoTabs) {
      counts.set(tab.title, (counts.get(tab.title) ?? 0) + 1);
    }
    return new Set(
      [...counts.entries()].filter(([, count]) => count > 1).map(([title]) => title),
    );
  }, [videoTabs]);

  const chipText = (video: { title: string; part_number: number | null }): string =>
    duplicatedTitles.has(video.title) && video.part_number !== null
      ? `${video.title} · ${partLabel(video.part_number)}`
      : video.title;

  const groups = useMemo(() => {
    const map = new Map<string, { video: LearningVideo; cards: LearningCard[] }>();
    for (const row of filteredRows) {
      const bucket = map.get(row.video.id);
      if (bucket) {
        bucket.cards.push(row.card);
      } else {
        map.set(row.video.id, { video: row.video, cards: [row.card] });
      }
    }
    return [...map.entries()].map(([videoId, value]) => ({ videoId, ...value }));
  }, [filteredRows]);

  const toggleGroup = (videoId: string) => {
    setExpandedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }
      return next;
    });
  };

  return (
    <div>
      <header className="page-head">
        <div className="page-head-row">
          <h1 className="h1">卡片库</h1>
          <label className="search" style={{ width: "min(22rem, 100%)" }}>
            <SearchIcon />
            <span className="sr-only">搜索卡片</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="搜索标题、说明或自己的笔记"
              autoComplete="off"
              maxLength={200}
            />
          </label>
        </div>
        <p className="lede">
          按视频分组，一个视频的卡片放在一起；点时间回到原视频的那一句。
        </p>
      </header>

      {rows !== null && rows.length > 0 && (
        <p className="stat-strip" aria-label="卡片库概览">
          <span>
            <b>{total}</b> 张匹配卡片
          </span>
          <span>
            <b>{selectedVideo === "all" ? videoTabs.length : 1}</b> 个来源视频
          </span>
        </p>
      )}

      <div className="filter-bar">
        <div className="segmented" role="tablist" aria-label="按视频筛选">
          <button
            type="button"
            role="tab"
            aria-selected={selectedVideo === "all"}
            className={selectedVideo === "all" ? "is-active" : undefined}
            onClick={() => { setSelectedVideo("all"); setOffset(0); }}
          >
            全部视频
            <span className="n">{facetTotal}</span>
          </button>
          {videoTabs.map((video) => (
            <button
              key={video.video_id}
              type="button"
              role="tab"
              aria-selected={selectedVideo === video.video_id}
              ref={selectedVideo === video.video_id ? activeChipRef : undefined}
              className={selectedVideo === video.video_id ? "is-active" : undefined}
              title={video.title}
              onClick={() => { setSelectedVideo(video.video_id); setOffset(0); }}
            >
              <span className="chip-label">{chipText(video)}</span>
              <span className="n">{video.count}</span>
            </button>
          ))}
        </div>
        <label className="card-kind-filter">
          <span className="sr-only">按内容类型筛选</span>
          <select
            className="input"
            value={kindFilter}
            onChange={(event) => {
              setKindFilter(event.currentTarget.value as "all" | "learning" | ContentKind);
              setOffset(0);
            }}
          >
            {KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`tag${starredOnly ? " is-active" : ""}`}
          aria-pressed={starredOnly}
          onClick={() => { setStarredOnly((value) => !value); setOffset(0); }}
        >
          只看收藏
        </button>
        <span className="spacer" />
        <span className="inline-note">
          当前页 {rows?.length ?? 0} 张 / 共 {total} 张
        </span>
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {hiddenNotice && (
        <div className="banner" role="status" style={{ marginBottom: "1rem" }}>
          <span className="banner-text">
            已隐藏《{hiddenNotice.title}》，可以在设置里恢复。
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void undoHide()}>
            撤销
          </button>
        </div>
      )}

      {loading && !page && <CardGroupsSkeleton />}
      {!queryPending && catalog.error && <EmptyState
        title={page ? "更新暂时失败，仍显示上次结果" : "暂时没能加载卡片"}
        body={catalog.error}
        actions={<button type="button" className="btn btn-ghost" onClick={catalog.reload}>重新加载</button>} />}

      {!loading && !catalog.error && rows !== null && rows.length === 0 && (
        <EmptyState title={hasFilter ? "没有匹配的卡片" : "还没有卡片"}
          body={hasFilter
            ? "换一个关键词，或清除筛选查看全部卡片。" : "视频整理完成后，要点卡片会出现在这里。"}
          actions={hasFilter
            ? <button type="button" className="btn btn-ghost" onClick={() => {
                setQuery(""); setDebouncedQuery(""); setSelectedVideo("all"); setKindFilter("all"); setStarredOnly(false); setOffset(0);
              }}>清除筛选</button>
            : <Link className="btn btn-ghost" to="/videos">去视频库</Link>} />
      )}

      <div
      className="card-groups"
      data-pending={loading && page ? "true" : undefined}
      aria-busy={loading}
    >
      {groups.slice(0, visibleGroups).map((group) => {
        const filteredToOne = selectedVideo === group.videoId;
        const expanded = filteredToOne || expandedGroups.has(group.videoId);
        const shown = expanded ? group.cards : group.cards.slice(0, GROUP_LIMIT);
        return (
          <section className="card-group" key={group.videoId}>
            <header className="card-group-head">
              <Link
                className="card-group-title"
                to={`/videos/${group.videoId}`}
                title={group.video.title}
              >
                {group.video.title}
              </Link>
              <span className="card-group-count">{group.cards.length} 张卡片</span>
              <span className="card-group-kind">
                {CONTENT_KIND_LABELS[contentKindOf(group.video)]}
              </span>
              {group.video.part_number !== null && (
                <span className="card-group-part">{partLabel(group.video.part_number)}</span>
              )}
              <Link className="card-group-link" to={`/videos/${group.videoId}`}>
                打开视频 →
              </Link>
            </header>
            <div className="card-group-grid">
              {shown.map((card) => {
                const row = { card, video: group.video };
                return (
                  <CardTile
                    key={card.id}
                    row={row}
                    query={debouncedQuery}
                    expanded={expandedCards.has(card.id)}
                    starBusy={starBusy.has(card.id)}
                    hiding={hidingId === card.id}
                    onToggleExpand={() =>
                      setExpandedCards((current) => {
                        const next = new Set(current);
                        if (next.has(card.id)) {
                          next.delete(card.id);
                        } else {
                          next.add(card.id);
                        }
                        return next;
                      })
                    }
                    onEdit={() => openEdit(row)}
                    onStar={() => void toggleStar(row)}
                    onHide={() => void hideCard(row)}
                    onEvidence={() => {
                      setDrawerCard(card);
                      setDrawerVideo(group.video);
                      setDrawerOpen(true);
                    }}
                  />
                );
              })}
            </div>
            {!filteredToOne && group.cards.length > GROUP_LIMIT && (
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                style={{ justifySelf: "start" }}
                aria-expanded={expanded}
                onClick={() => toggleGroup(group.videoId)}
              >
                {expanded ? "收起" : `显示全部 ${group.cards.length} 张`}
              </button>
            )}
          </section>
        );
      })}

      {groups.length > visibleGroups && (
        <div className="card-groups-more">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() =>
              setVisibleGroups((count) => Math.min(groups.length, count + INITIAL_GROUPS))
            }
          >
            加载更多视频（还有 {groups.length - visibleGroups} 组）
          </button>
        </div>
      )}
      </div>

      <Pagination total={total} offset={offset} limit={PAGE_SIZE} busy={catalog.pending || queryPending} onChange={setOffset} />

      <EvidenceDrawer
        card={drawerCard}
        video={drawerVideo}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />

      {editing && <CardEditorDialog key={editing.card.id} card={editing.card}
        onSaved={(updated) => {
          setRows((previous) => previous.map((item) =>
            item.card.id === updated.id ? { ...item, card: { ...item.card, ...updated } } : item));
          catalog.refresh(true);
        }}
        onClose={() => setEditing(null)} />}
    </div>
  );
}
