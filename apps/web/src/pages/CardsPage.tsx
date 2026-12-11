import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { LearningCard, LearningVideo } from "@knowflow/contracts";

import { listCards, patchCard } from "../api";
import { ErrorBar } from "../components/Bars";
import { Dialog } from "../components/Dialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { Pagination } from "../components/Pagination";
import { CardGroupsSkeleton } from "../components/Skeleton";
import {
  DownloadIcon,
  EditIcon,
  ExternalIcon,
  SearchIcon,
  StarIcon,
} from "../components/icons";
import { downloadCardImage, type CardImageInput } from "../lib/card-image";
import { errorMessage, formatRange, originalUrlAt, partLabel } from "../lib/format";
import { Link } from "../router";

// 首屏只渲染前 3 组、每组最多 6 张，把初始 DOM 压在 20 张卡片以内；
// 剩余视频组用「加载更多」逐批展开，避免一次渲染整库卡片。
const INITIAL_GROUPS = 3;
const GROUP_LIMIT = 6;

const TYPE_LABELS: Record<LearningCard["type"], string> = {
  fact: "事实",
  concept: "概念",
  method: "方法",
  pitfall: "坑点",
  highlight: "亮点",
  quote: "原话",
  opinion: "观点",
  context: "背景",
};

interface CardRow {
  card: LearningCard;
  video: LearningVideo;
}

function imageInput(row: CardRow): CardImageInput {
  const first = row.card.evidence[0];
  return {
    title: row.card.user_title ?? row.card.title,
    explanation: row.card.user_explanation ?? row.card.explanation,
    typeLabel: TYPE_LABELS[row.card.type],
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
  const [rows, setRows] = useState<CardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selectedVideo, setSelectedVideo] = useState<string>("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [visibleGroups, setVisibleGroups] = useState(INITIAL_GROUPS);
  const [drawerCard, setDrawerCard] = useState<LearningCard | null>(null);
  const [drawerVideo, setDrawerVideo] = useState<LearningVideo | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CardRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editExplanation, setEditExplanation] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const sequence = useRef(0);
  const PAGE_SIZE = 30;
  useEffect(() => {
    const timer = window.setTimeout(() => { setDebouncedQuery(query.trim()); setOffset(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const load = useCallback(async () => {
    const id = ++sequence.current;
    setError(null);
    setRows(null);
    try {
      const page = await listCards({ limit: PAGE_SIZE, offset, q: debouncedQuery,
        starred: starredOnly, videoId: selectedVideo === "all" ? undefined : selectedVideo });
      if (sequence.current !== id) return;
      setRows(page.items);
      setTotal(page.total);
    } catch (caught) {
      if (sequence.current !== id) return;
      setRows([]);
      setError(errorMessage(caught));
    }
  }, [offset, debouncedQuery, starredOnly, selectedVideo]);
  useEffect(() => {
    void load();
    return () => { sequence.current += 1; };
  }, [load]);

  // 换筛选条件后回到第一屏，避免「加载更多」的旧状态把首屏重新撑大。
  useEffect(() => {
    setVisibleGroups(INITIAL_GROUPS);
  }, [query, selectedVideo, starredOnly]);

  const toggleStar = async (row: CardRow) => {
    const next = !row.card.starred;
    setRows((previous) =>
      previous
        ? previous.map((item) =>
            item.card.id === row.card.id
              ? { ...item, card: { ...item.card, starred: next } }
              : item,
          )
        : previous,
    );
    try {
      const updated = await patchCard(row.card.id, { starred: next });
      setRows((previous) =>
        previous
          ? previous.map((item) =>
              item.card.id === row.card.id ? { ...item, card: updated } : item,
            )
          : previous,
      );
    } catch (caught) {
      setError(errorMessage(caught));
      void load();
    }
  };

  const openEdit = (row: CardRow) => {
    setEditing(row);
    setEditTitle(row.card.user_title ?? row.card.title);
    setEditExplanation(row.card.user_explanation ?? row.card.explanation);
    setEditNote(row.card.user_note ?? "");
  };

  const saveEdit = async () => {
    if (!editing) {
      return;
    }
    setEditBusy(true);
    try {
      const updated = await patchCard(editing.card.id, {
        user_title: editTitle.trim() || null,
        user_explanation: editExplanation.trim() || null,
        user_note: editNote.trim() || null,
      });
      setRows((previous) =>
        previous
          ? previous.map((item) =>
              item.card.id === updated.id ? { ...item, card: updated } : item,
            )
          : previous,
      );
      setEditing(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setEditBusy(false);
    }
  };

  const filteredRows = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (starredOnly && !row.card.starred) {
        return false;
      }
      if (selectedVideo !== "all" && row.video.id !== selectedVideo) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      const text = `${row.card.user_title ?? row.card.title} ${row.card.user_explanation ?? row.card.explanation} ${row.card.user_note ?? ""} ${row.video.title}`.toLowerCase();
      return text.includes(keyword);
    });
  }, [rows, starredOnly, selectedVideo, query]);

  const videoTabs = useMemo(() => {
    const map = new Map<
      string,
      { id: string; title: string; partNumber: number | null; count: number }
    >();
    for (const row of rows ?? []) {
      const bucket = map.get(row.video.id);
      if (bucket) {
        bucket.count += 1;
      } else {
        map.set(row.video.id, {
          id: row.video.id,
          title: row.video.title,
          partNumber: row.video.part_number,
          count: 1,
        });
      }
    }
    return [...map.values()];
  }, [rows]);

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

  const chipText = (video: { title: string; partNumber: number | null }): string =>
    duplicatedTitles.has(video.title) && video.partNumber !== null
      ? `${video.title} · ${partLabel(video.partNumber)}`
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

  const stats = useMemo(() => {
    const all = rows ?? [];
    return {
      total: all.length,
      starred: all.filter((row) => row.card.starred).length,
      videos: new Set(all.map((row) => row.video.id)).size,
    };
  }, [rows]);

  const renderCard = (row: CardRow) => {
    const first = row.card.evidence[0];
    return (
      <article className={`note-card is-${row.card.type}`} key={row.card.id}>
        <header className="note-head">
          <span className={`card-type is-${row.card.type}`}>
            {TYPE_LABELS[row.card.type]}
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
            onClick={() => void toggleStar(row)}
          >
            <StarIcon filled={row.card.starred} />
          </button>
        </header>

        <h3 className="note-title">{row.card.user_title ?? row.card.title}</h3>
        <p className="note-text">{row.card.user_explanation ?? row.card.explanation}</p>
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
            <b>{stats.videos}</b> 个当前页来源视频
          </span>
          <span>
            <b>{stats.starred}</b> 张当前页收藏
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
            <span className="n">{rows?.length ?? 0}</span>
          </button>
          {videoTabs.map((video) => (
            <button
              key={video.id}
              type="button"
              role="tab"
              aria-selected={selectedVideo === video.id}
              className={selectedVideo === video.id ? "is-active" : undefined}
              title={video.title}
              onClick={() => { setSelectedVideo(video.id); setOffset(0); }}
            >
              <span className="chip-label">{chipText(video)}</span>
              <span className="n">{video.count}</span>
            </button>
          ))}
        </div>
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
          显示 {filteredRows.length} / {rows?.length ?? 0}
        </span>
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {rows === null && <CardGroupsSkeleton />}

      {rows !== null && rows.length === 0 && (
        <div className="empty">
          <h2>还没有卡片</h2>
          <p>视频解析完成后，要点卡片会自动出现在这里。</p>
          <Link className="btn btn-ghost" to="/videos">
            去视频库
          </Link>
        </div>
      )}

      {rows !== null && rows.length > 0 && filteredRows.length === 0 && (
        <div className="empty">
          <h2>没有匹配的卡片</h2>
          <p>换一个关键词，或者取消筛选条件。</p>
        </div>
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

      <Pagination total={total} offset={offset} limit={PAGE_SIZE} busy={rows === null} onChange={setOffset} />

      <EvidenceDrawer
        card={drawerCard}
        video={drawerVideo}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      />

      <Dialog open={editing !== null} title="编辑卡片" onClose={() => setEditing(null)}>
        <label className="field">
          <span>标题</span>
          <input
            className="input"
            value={editTitle}
            maxLength={200}
            onChange={(event) => setEditTitle(event.currentTarget.value)}
          />
        </label>
        <label className="field">
          <span>说明</span>
          <textarea
            className="textarea"
            value={editExplanation}
            onChange={(event) => setEditExplanation(event.currentTarget.value)}
          />
        </label>
        <label className="field">
          <span>备注（只给自己看）</span>
          <textarea
            className="textarea"
            value={editNote}
            onChange={(event) => setEditNote(event.currentTarget.value)}
          />
        </label>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
            取消
          </button>
          <button type="button" className="btn" onClick={() => void saveEdit()} disabled={editBusy}>
            {editBusy ? "正在保存" : "保存"}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
