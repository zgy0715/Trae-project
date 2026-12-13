import { useEffect, useMemo, useRef, useState } from "react";

import type { ContentKind, LearningCard, LearningVideo } from "@knowflow/contracts";

import { listCards, patchCard } from "../api";
import { ErrorBar } from "../components/Bars";
import { EmptyState } from "../components/EmptyState";
import { CardEditorDialog } from "../components/CardEditorDialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { Pagination } from "../components/Pagination";
import { CardGroupsSkeleton } from "../components/Skeleton";
import {
  DownloadIcon,
  EditIcon,
  EyeIcon,
  ExternalIcon,
  SearchIcon,
  StarIcon,
} from "../components/icons";
import { downloadCardImage, type CardImageInput } from "../lib/card-image";
import { CONTENT_KIND_LABELS, cardTypeLabel, contentKindOf } from "../lib/content-kind";
import { errorMessage, formatRange, originalUrlAt, partLabel } from "../lib/format";
import { Link } from "../router";
import { useCatalogPage } from "../lib/use-catalog-page";

// 首屏只渲染前 3 组、每组最多 6 张，把初始 DOM 压在 20 张卡片以内；
// 剩余视频组用「加载更多」逐批展开，避免一次渲染整库卡片。
const INITIAL_GROUPS = 3;
const GROUP_LIMIT = 6;

const KIND_OPTIONS: { value: "all" | "learning" | ContentKind; label: string }[] = [
  { value: "all", label: "全部内容" },
  { value: "learning", label: "只看学习" },
  { value: "game", label: "游戏" },
  { value: "food", label: "美食" },
  { value: "interview", label: "访谈" },
  { value: "other", label: "其他" },
];

interface CardRow {
  card: LearningCard;
  video: LearningVideo;
}

function imageInput(row: CardRow): CardImageInput {
  const first = row.card.evidence[0];
  return {
    title: row.card.user_title ?? row.card.title,
    explanation: row.card.user_explanation ?? row.card.explanation,
    typeLabel: cardTypeLabel(contentKindOf(row.video), row.card.type),
    keyPoints: row.card.key_points,
    videoTitle: row.video.title,
    evidence: first
      ? {
          text: first.text,
          timeLabel: formatRange(first.start_seconds, first.end_seconds),
        }
      : null,
  };
}

export function CardsPage() {
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedVideo, setSelectedVideo] = useState<string>(() =>
    new URLSearchParams(window.location.search).get("video") ?? "all",
  );
  const [hidingId, setHidingId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | "learning" | ContentKind>("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [visibleGroups, setVisibleGroups] = useState(INITIAL_GROUPS);
  const [drawerCard, setDrawerCard] = useState<LearningCard | null>(null);
  const [drawerVideo, setDrawerVideo] = useState<LearningVideo | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CardRow | null>(null);

  const [offset, setOffset] = useState(0);
  const [debouncedQuery, setDebouncedQuery] = useState("");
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
  const rows = queryPending ? null : catalog.data?.items ?? null;
  const total = catalog.data?.total ?? 0;
  useEffect(() => {
    if (catalog.data && offset > 0 && offset >= catalog.data.total) {
      setOffset(Math.max(0, Math.ceil(catalog.data.total / PAGE_SIZE) - 1) * PAGE_SIZE);
    }
  }, [catalog.data, offset]);
  const setRows = (transform: (rows: CardRow[]) => CardRow[]) =>
    catalog.update((page) => ({ ...page, items: transform(page.items) }));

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
      catalog.refresh(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setHidingId(null);
    }
  };

  const openEdit = (row: CardRow) => setEditing(row);
  // 接口会同时检索生成原文与个人改写；页面不能再按当前显示文字二次过滤。
  const filteredRows = rows ?? [];

  // 视频筛选来自服务端 facets（当前搜索条件下的全量来源视频），
  // 不能只从当前页 30 张卡片里推导，否则换视频要先回到「全部视频」翻页。
  const videoTabs = catalog.data?.facets ?? [];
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

  const renderCard = (row: CardRow) => {
    const first = row.card.evidence[0];
    const kind = contentKindOf(row.video);
    return (
      <article className={`note-card is-${row.card.type}`} key={row.card.id}>
        <header className="note-head">
          <span className={`card-type is-${row.card.type}`}>
            {cardTypeLabel(kind, row.card.type)}
          </span>
          <span className="spacer" />
          <button
            type="button"
            className="icon-btn"
            aria-label="编辑卡片"
            onClick={() => openEdit(row)}
          >
            <EditIcon />
          </button>
          <button
            type="button"
            className={`icon-btn${row.card.starred ? " is-on" : ""}`}
            aria-label={row.card.starred ? "取消收藏" : "收藏"}
            aria-pressed={row.card.starred}
            disabled={starBusy.has(row.card.id)}
            onClick={() => void toggleStar(row)}
          >
            <StarIcon filled={row.card.starred} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="隐藏卡片"
            title="隐藏卡片"
            disabled={hidingId === row.card.id}
            onClick={() => void hideCard(row)}
          >
            <EyeIcon />
          </button>
        </header>

        <h3 className="note-title">{row.card.user_title ?? row.card.title}</h3>
        <p className="note-text">{row.card.user_explanation ?? row.card.explanation}</p>
        {debouncedQuery && (row.card.user_title !== null || row.card.user_explanation !== null) && (
          row.card.title.toLowerCase().includes(debouncedQuery.toLowerCase())
          || row.card.explanation.toLowerCase().includes(debouncedQuery.toLowerCase())
        ) && <p className="inline-note">原内容也匹配“{debouncedQuery}” · 可打开视频查看</p>}
        {row.card.user_note && <p className="card-note">我的笔记：{row.card.user_note}</p>}
        {row.card.previous_analysis && <p className="inline-note">之前保存的整理 · 原字幕证据保留</p>}

        <footer className="note-foot">
          {first && (
            <a
              className="evidence-chip"
              href={originalUrlAt(row.video.original_url, first.start_seconds)}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalIcon />
              {formatRange(first.start_seconds, first.end_seconds)}
            </a>
          )}
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => {
              setDrawerCard(row.card);
              setDrawerVideo(row.video);
              setDrawerOpen(true);
            }}
          >
            查看原话
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() =>
              void downloadCardImage(
                imageInput(row),
                row.card.user_title ?? row.card.title,
              ).catch(() => {
                window.alert("生成卡片图失败，请刷新后重试。");
              })
            }
          >
            <DownloadIcon />
            存为图片
          </button>
        </footer>
      </article>
    );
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
            <b>{videoTabs.length}</b> 个来源视频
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

      {(queryPending || catalog.loading) && <CardGroupsSkeleton />}
      {!queryPending && catalog.error && <EmptyState
        title={catalog.data ? "更新暂时失败，仍显示上次结果" : "暂时没能加载卡片"}
        body={catalog.error}
        actions={<button type="button" className="btn btn-ghost" onClick={catalog.reload}>重新加载</button>} />}

      {!catalog.error && rows !== null && rows.length === 0 && (
        <EmptyState title={hasFilter ? "没有匹配的卡片" : "还没有卡片"}
          body={hasFilter
            ? "换一个关键词，或清除筛选查看全部卡片。" : "视频整理完成后，要点卡片会出现在这里。"}
          actions={hasFilter
            ? <button type="button" className="btn btn-ghost" onClick={() => {
                setQuery(""); setDebouncedQuery(""); setSelectedVideo("all"); setKindFilter("all"); setStarredOnly(false); setOffset(0);
              }}>清除筛选</button>
            : <Link className="btn btn-ghost" to="/videos">去视频库</Link>} />
      )}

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
              {shown.map((card) => renderCard({ card, video: group.video }))}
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
