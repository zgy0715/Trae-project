import { useCallback, useEffect, useMemo, useState } from "react";

import type { LearningCard, LearningVideo, VideoListItem } from "@knowflow/contracts";

import { getLearning, listVideos, patchCard } from "../api";
import { ErrorBar } from "../components/Bars";
import { Dialog } from "../components/Dialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import {
  DownloadIcon,
  EditIcon,
  ExternalIcon,
  SearchIcon,
  StarIcon,
} from "../components/icons";
import { downloadCardImage, type CardImageInput } from "../lib/card-image";
import { errorMessage, formatRange, originalUrlAt } from "../lib/format";
import { Link } from "../router";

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

const TYPE_ORDER: LearningCard["type"][] = [
  "fact",
  "concept",
  "method",
  "pitfall",
  "highlight",
  "quote",
  "opinion",
  "context",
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
  const [type, setType] = useState<"all" | LearningCard["type"]>("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [drawerCard, setDrawerCard] = useState<LearningCard | null>(null);
  const [drawerVideo, setDrawerVideo] = useState<LearningVideo | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<CardRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editExplanation, setEditExplanation] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const list = await listVideos({ limit: 100 });
      const parsed = list.items.filter(
        (item: VideoListItem) => item.analysis_status === "succeeded",
      );
      const results = await Promise.all(
        parsed.map((item) =>
          getLearning(item.id)
            .then((learning) =>
              learning.cards.map((card) => ({ card, video: learning.video })),
            )
            .catch(() => [] as CardRow[]),
        ),
      );
      setRows(results.flat());
    } catch (caught) {
      setRows([]);
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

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

  const presentTypes = useMemo(() => {
    const seen = new Set((rows ?? []).map((row) => row.card.type));
    return TYPE_ORDER.filter((item) => seen.has(item));
  }, [rows]);

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (type !== "all" && row.card.type !== type) {
        return false;
      }
      if (starredOnly && !row.card.starred) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      const text = `${row.card.user_title ?? row.card.title} ${
        row.card.user_explanation ?? row.card.explanation
      }`.toLowerCase();
      return text.includes(keyword);
    });
  }, [rows, type, starredOnly, query]);

  const stats = useMemo(() => {
    const all = rows ?? [];
    return {
      total: all.length,
      starred: all.filter((row) => row.card.starred).length,
      videos: new Set(all.map((row) => row.video.id)).size,
    };
  }, [rows]);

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
              placeholder="搜索卡片标题或说明"
              autoComplete="off"
            />
          </label>
        </div>
        <p className="lede">
          所有视频解析出来的要点卡片都在这里，按类型和收藏筛选，点时间回到原视频。
        </p>
      </header>

      {rows !== null && rows.length > 0 && (
        <div className="metrics" role="group" aria-label="卡片库概览">
          <div className="metric">
            <span className="metric-value">{stats.total}</span>
            <span className="metric-label">卡片</span>
          </div>
          <div className="metric">
            <span className="metric-value">{stats.videos}</span>
            <span className="metric-label">来自视频</span>
          </div>
          <div className="metric is-accent">
            <span className="metric-value">{stats.starred}</span>
            <span className="metric-label">已收藏</span>
          </div>
        </div>
      )}

      <div className="page-head-row" style={{ marginBottom: "1rem" }}>
        <div className="segmented" role="tablist" aria-label="按类型筛选">
          {[{ id: "all" as const, label: "全部" }, ...presentTypes.map((item) => ({
            id: item,
            label: TYPE_LABELS[item],
          }))].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={type === item.id}
              className={type === item.id ? "is-active" : undefined}
              onClick={() => setType(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`tag${starredOnly ? " is-active" : ""}`}
          aria-pressed={starredOnly}
          onClick={() => setStarredOnly((value) => !value)}
        >
          只看收藏
        </button>
        <span className="spacer" />
        <span className="inline-note">
          显示 {visible.length} / {rows?.length ?? 0}
        </span>
      </div>

      <ErrorBar message={error} onDismiss={() => setError(null)} />

      {rows === null && (
        <div className="cards" aria-busy="true">
          {[0, 1, 2, 3].map((index) => (
            <div className="card" key={index}>
              <div className="skeleton sk-line is-sm" />
              <div className="skeleton sk-line is-lg" />
              <div className="skeleton sk-line is-short" />
            </div>
          ))}
        </div>
      )}

      {rows !== null && rows.length === 0 && (
        <div className="empty">
          <h2>还没有卡片</h2>
          <p>视频解析完成后，要点卡片会自动出现在这里。</p>
          <Link className="btn btn-ghost" to="/videos">
            去视频库
          </Link>
        </div>
      )}

      {rows !== null && rows.length > 0 && visible.length === 0 && (
        <div className="empty">
          <h2>没有匹配的卡片</h2>
          <p>换一个关键词，或者取消筛选条件。</p>
        </div>
      )}

      {visible.length > 0 && (
        <div className="cards">
          {visible.map((row) => {
            const first = row.card.evidence[0];
            return (
              <article className="card" key={row.card.id}>
                <header className="card-head">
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

                <h3 className="card-title">{row.card.user_title ?? row.card.title}</h3>
                <p className="card-text">{row.card.user_explanation ?? row.card.explanation}</p>

                <footer className="card-foot">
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
                    全部证据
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
                  <span className="spacer" />
                  <Link
                    className="btn btn-quiet btn-sm card-video-link"
                    to={`/videos/${row.video.id}`}
                    title={row.video.title}
                  >
                    {row.video.title}
                  </Link>
                </footer>
              </article>
            );
          })}
        </div>
      )}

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
