import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  AnalysisStatus,
  Chapter,
  JobInfo,
  JobStage,
  KnowledgeBaseSummary,
  LearningCard,
  LearningResult,
} from "@knowflow/contracts";

import {
  ApiRequestError,
  addVideoToKnowledgeBase,
  createAnalysis,
  getJob,
  getLearning,
  listKnowledgeBases,
  listTranscripts,
  listVideos,
  patchCard,
  retryJob,
  type SubtitleTrackInfo,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { Dialog } from "../components/Dialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { QaPanel } from "../components/QaPanel";
import { DetailSkeleton } from "../components/Skeleton";
import {
  ChevronIcon,
  DownloadIcon,
  EditIcon,
  ExternalIcon,
  PlusIcon,
  RefreshIcon,
  StarIcon,
} from "../components/icons";
import {
  errorMessage,
  formatClock,
  formatElapsed,
  formatRange,
  newIdempotencyKey,
  originalUrlAt,
  partLabel,
} from "../lib/format";
import { forgetHiddenCard, rememberHiddenCard } from "../lib/hidden-cards";
import { useNow, useVisibleInterval } from "../lib/use-visible-interval";
import { Link } from "../router";

const STAGE_ORDER: JobStage[] = [
  "loading_transcript",
  "quick",
  "detailed",
  "cards",
  "validating",
];

const STAGE_LABELS: Record<JobStage, string> = {
  loading_transcript: "读取字幕",
  quick: "速览",
  detailed: "章节",
  cards: "要点卡片",
  validating: "证据校验",
};

const CARD_TYPE_LABELS: Record<LearningCard["type"], string> = {
  fact: "事实",
  concept: "概念",
  method: "方法",
  pitfall: "易错",
};

const ERROR_LABELS: Record<string, string> = {
  LLM_NOT_CONFIGURED: "尚未配置模型密钥。请在 server/.env 设置 DEEPSEEK_API_KEY 后重新解析。",
  LLM_TIMEOUT: "模型响应超时，可以重试一次。",
  LLM_HTTP_ERROR: "模型服务暂时不可用，请稍后重试。",
  JSON_INVALID: "模型输出格式异常，自动修复一次后仍然失败。",
  EVIDENCE_INVALID: "生成的章节或卡片证据不足，本次结果没有发布。",
  TRANSCRIPT_TOO_LONG: "字幕超过 2 万字，请拆分视频或使用较短分 P。",
  SUBTITLE_NOT_FOUND: "这个视频还没有可用字幕。",
  INTERNAL_ERROR: "解析任务遇到未预期错误，请重试。",
};

function friendlyError(job: JobInfo | null): string {
  if (!job?.error) {
    return "解析任务没有完成，请重试。";
  }
  return ERROR_LABELS[job.error.code] ?? job.error.message;
}

function download(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toMarkdown(learning: LearningResult): string {
  const { video, quick_summary: quick, detailed_summary: detailed, cards } = learning;
  const lines: string[] = [`# ${video.title}`, ""];
  lines.push(`- 原始视频：${video.original_url}`);
  lines.push(`- 分 P：${partLabel(video.part_number)}`);
  if (learning.analysis) {
    lines.push(`- 解析时间：${new Date(learning.analysis.published_at ?? learning.analysis.created_at).toLocaleString("zh-CN")}`);
    lines.push(`- 模型：${learning.analysis.model}（${learning.analysis.pipeline_version}）`);
  }
  lines.push("");

  if (quick) {
    lines.push("## 速览", "", quick.headline, "");
    if (quick.bullets.length > 0) {
      lines.push(...quick.bullets.map((bullet) => `- ${bullet}`), "");
    }
    if (quick.key_terms.length > 0) {
      lines.push(`关键词：${quick.key_terms.join("、")}`, "");
    }
  }

  if (detailed.overview) {
    lines.push("## 详述", "", detailed.overview, "");
  }

  if (detailed.chapters.length > 0) {
    lines.push("## 章节", "");
    detailed.chapters.forEach((chapter) => {
      lines.push(
        `### ${chapter.index}. ${chapter.title}（${formatRange(chapter.start_seconds, chapter.end_seconds)}）`,
        "",
        chapter.summary,
        "",
      );
    });
  }

  if (cards.length > 0) {
    lines.push("## 要点卡片", "");
    cards.forEach((card, index) => {
      lines.push(
        `### ${index + 1}. [${CARD_TYPE_LABELS[card.type]}] ${card.user_title ?? card.title}`,
        "",
        card.user_explanation ?? card.explanation,
        "",
      );
      if (card.key_points.length > 0) {
        lines.push(...card.key_points.map((point) => `- ${point}`), "");
      }
      if (card.user_note) {
        lines.push(`> 备注：${card.user_note}`, "");
      }
      card.evidence.forEach((segment) => {
        lines.push(
          `> 证据 ${formatRange(segment.start_seconds, segment.end_seconds)}：${segment.text}`,
        );
      });
      lines.push("");
    });
  }

  return lines.join("\n");
}

interface CardNoteProps {
  card: LearningCard;
  videoUrl: string;
  onStar: (card: LearningCard) => void;
  onHide: (card: LearningCard) => void;
  onEdit: (card: LearningCard) => void;
  onEvidence: (card: LearningCard) => void;
}

function CardNote({ card, videoUrl, onStar, onHide, onEdit, onEvidence }: CardNoteProps) {
  const shown = card.evidence.slice(0, 2);
  const extra = card.evidence.length - shown.length;

  return (
    <article className="note" id={`card-${card.id}`}>
      <div className={`note-type is-${card.type}`}>{CARD_TYPE_LABELS[card.type]}</div>
      <div>
        <h3 className="note-title">{card.user_title ?? card.title}</h3>
        <p className="note-body">{card.user_explanation ?? card.explanation}</p>

        {card.key_points.length > 0 && (
          <ul className="note-points">
            {card.key_points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        )}

        {card.user_note && <p className="note-user">备注：{card.user_note}</p>}

        {shown.length > 0 && (
          <div className="evidence-list" style={{ marginTop: "0.75rem" }}>
            {shown.map((segment) => (
              <div className="quote" key={segment.segment_id}>
                <p className="quote-text">{segment.text}</p>
                <a
                  className="quote-meta"
                  href={originalUrlAt(videoUrl, segment.start_seconds)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalIcon />
                  {formatRange(segment.start_seconds, segment.end_seconds)} · 回到原视频
                </a>
              </div>
            ))}
          </div>
        )}

        <div className="note-foot">
          <button
            type="button"
            className={`icon-btn${card.starred ? " is-on" : ""}`}
            aria-label={card.starred ? "取消收藏" : "收藏"}
            aria-pressed={card.starred}
            onClick={() => onStar(card)}
          >
            <StarIcon filled={card.starred} />
          </button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => onEdit(card)}>
            <EditIcon />
            编辑
          </button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => onEvidence(card)}>
            全部证据{extra > 0 ? `（+${extra}）` : ""}
          </button>
          <span className="spacer" />
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => onHide(card)}>
            隐藏
          </button>
        </div>
      </div>
    </article>
  );
}

interface VideoPageProps {
  videoId: string;
}

export function VideoPage({ videoId }: VideoPageProps) {
  const [learning, setLearning] = useState<LearningResult | null>(null);
  const [tracks, setTracks] = useState<SubtitleTrackInfo[] | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [listStatus, setListStatus] = useState<AnalysisStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drawerCard, setDrawerCard] = useState<LearningCard | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<LearningCard | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editExplanation, setEditExplanation] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [allKbs, setAllKbs] = useState<KnowledgeBaseSummary[]>([]);
  const [memberships, setMemberships] = useState<KnowledgeBaseSummary[]>([]);
  const [kbBusy, setKbBusy] = useState<string | null>(null);
  const [kbNotice, setKbNotice] = useState<string | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
  const [kbMenuOpen, setKbMenuOpen] = useState(false);
  const [searchTick, setSearchTick] = useState(0);
  const closeTimer = useRef<number | null>(null);
  const handledTickRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [learningData, trackList] = await Promise.all([
        getLearning(videoId),
        listTranscripts(videoId),
      ]);
      setLearning(learningData);
      setTracks(trackList);

      try {
        const list = await listVideos({ limit: 100 });
        const item = list.items.find((entry) => entry.id === videoId);
        setListStatus(item?.analysis_status ?? null);
        if (item?.active_job) {
          setActiveJobId(item.active_job.id);
          const jobData = await getJob(item.active_job.id);
          setJob(jobData);
          if (jobData.status === "succeeded") {
            setActiveJobId(null);
            setJob(null);
            setLearning(await getLearning(videoId));
          }
        }
      } catch {
        // 列表只用于发现进行中的任务；失败不阻塞已发布内容。
      }
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        setPageError("找不到这个视频，它可能已被删除。");
      } else {
        setPageError(errorMessage(caught));
      }
    } finally {
      setLoading(false);
    }
  }, [videoId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadKbs = useCallback(async () => {
    try {
      const [all, mine] = await Promise.all([listKnowledgeBases(), listKnowledgeBases(videoId)]);
      setAllKbs(all.items);
      setMemberships(mine.items);
    } catch {
      // 知识库信息不阻塞视频内容。
    }
  }, [videoId]);

  useEffect(() => {
    void loadKbs();
  }, [loadKbs]);

  useEffect(() => {
    const handlePop = () => setSearchTick((value) => value + 1);
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  const addToKb = async (kb: KnowledgeBaseSummary) => {
    setKbBusy(kb.id);
    setKbError(null);
    setKbNotice(null);
    try {
      await addVideoToKnowledgeBase(kb.id, videoId);
      setKbNotice(`已加入「${kb.name}」。`);
      setKbMenuOpen(false);
      await loadKbs();
    } catch (caught) {
      setKbError(errorMessage(caught));
    } finally {
      setKbBusy(null);
    }
  };

  const poll = useCallback(async () => {
    if (activeJobId) {
      try {
        const jobData = await getJob(activeJobId);
        setJob(jobData);
        if (jobData.status === "succeeded") {
          setActiveJobId(null);
          setJob(null);
          setListStatus("succeeded");
          setLearning(await getLearning(videoId));
        } else if (jobData.status === "failed") {
          setActiveJobId(null);
          setListStatus("failed");
        }
      } catch {
        // 轮询失败保留当前状态，下个周期继续。
      }
      return;
    }

    if (listStatus === "queued" || listStatus === "processing") {
      try {
        const [list, learningData] = await Promise.all([
          listVideos({ limit: 100 }),
          getLearning(videoId),
        ]);
        const item = list.items.find((entry) => entry.id === videoId);
        setListStatus(item?.analysis_status ?? null);
        setLearning(learningData);
        if (item?.active_job) {
          setActiveJobId(item.active_job.id);
          setJob(await getJob(item.active_job.id));
        }
      } catch {
        // 忽略一次轮询失败。
      }
    }
  }, [activeJobId, listStatus, videoId]);

  const polling = Boolean(activeJobId) || listStatus === "queued" || listStatus === "processing";
  useVisibleInterval(() => void poll(), 2500, polling);

  const jobActive = job?.status === "queued" || job?.status === "processing";
  const now = useNow(Boolean(jobActive));
  const elapsedSeconds = job
    ? Math.max(0, (now - new Date(job.started_at ?? job.created_at).getTime()) / 1000)
    : 0;

  const startAnalysis = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const created = await createAnalysis(videoId, newIdempotencyKey("web"));
      setListStatus(
        created.status === "failed"
          ? "failed"
          : created.status === "processing"
            ? "processing"
            : "queued",
      );
      const jobData = await getJob(created.job_id);
      setJob(jobData);
      if (jobData.status === "queued" || jobData.status === "processing") {
        setActiveJobId(jobData.id);
      } else {
        setActiveJobId(null);
        if (jobData.status === "succeeded") {
          setLearning(await getLearning(videoId));
        }
      }
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const retry = async () => {
    if (!job) {
      await startAnalysis();
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const next = await retryJob(job.id);
      setJob(next);
      setActiveJobId(next.id);
      setListStatus(next.status === "processing" ? "processing" : "queued");
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const updateCard = (cardId: string, patch: Partial<LearningCard>) => {
    setLearning((previous) =>
      previous
        ? {
            ...previous,
            cards: previous.cards.map((card) =>
              card.id === cardId ? { ...card, ...patch } : card,
            ),
          }
        : previous,
    );
  };

  const toggleStar = async (card: LearningCard) => {
    const next = !card.starred;
    updateCard(card.id, { starred: next });
    try {
      const updated = await patchCard(card.id, { starred: next });
      updateCard(card.id, { starred: updated.starred });
    } catch (caught) {
      updateCard(card.id, { starred: card.starred });
      setActionError(errorMessage(caught));
    }
  };

  const hideCard = async (card: LearningCard) => {
    setDrawerOpen(false);
    setDrawerCard(null);
    setLearning((previous) =>
      previous
        ? { ...previous, cards: previous.cards.filter((item) => item.id !== card.id) }
        : previous,
    );
    rememberHiddenCard({
      cardId: card.id,
      videoId,
      title: card.user_title ?? card.title,
    });
    try {
      await patchCard(card.id, { status: "hidden" });
    } catch (caught) {
      forgetHiddenCard(card.id);
      setActionError(errorMessage(caught));
      try {
        setLearning(await getLearning(videoId));
      } catch {
        // 保留当前视图，用户可刷新页面。
      }
    }
  };

  const openDrawer = (card: LearningCard) => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setDrawerCard(card);
    window.requestAnimationFrame(() => setDrawerOpen(true));
  };

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
    }
    closeTimer.current = window.setTimeout(() => {
      setDrawerCard(null);
      closeTimer.current = null;
    }, 480);
  }, []);

  const openEdit = (card: LearningCard) => {
    setEditing(card);
    setEditTitle(card.user_title ?? card.title);
    setEditExplanation(card.user_explanation ?? card.explanation);
    setEditNote(card.user_note ?? "");
  };

  const saveEdit = async () => {
    if (!editing) {
      return;
    }
    setEditBusy(true);
    setActionError(null);
    try {
      const updated = await patchCard(editing.id, {
        user_title: editTitle.trim() || null,
        user_explanation: editExplanation.trim() || null,
        user_note: editNote.trim() || null,
      });
      updateCard(editing.id, {
        user_title: updated.user_title,
        user_explanation: updated.user_explanation,
        user_note: updated.user_note,
      });
      setEditing(null);
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setEditBusy(false);
    }
  };

  useEffect(() => {
    return () => {
      if (closeTimer.current !== null) {
        window.clearTimeout(closeTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!learning || handledTickRef.current === searchTick) {
      return;
    }
    const raw = new URLSearchParams(window.location.search).get("t");
    if (!raw) {
      return;
    }
    const seconds = Number(raw);
    if (!Number.isFinite(seconds)) {
      return;
    }
    let target = learning.cards.find((card) =>
      card.evidence.some(
        (item) => seconds >= item.start_seconds - 0.5 && seconds <= item.end_seconds + 0.5,
      ),
    );
    if (!target) {
      let best: { card: LearningCard; distance: number } | null = null;
      for (const card of learning.cards) {
        for (const item of card.evidence) {
          const distance = Math.abs(item.start_seconds - seconds);
          if (!best || distance < best.distance) {
            best = { card, distance };
          }
        }
      }
      target = best?.card;
    }
    if (!target) {
      return;
    }
    const timer = window.setTimeout(() => {
      handledTickRef.current = searchTick;
      document
        .getElementById(`card-${target.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      openDrawer(target);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [learning, searchTick]);

  const scrollTo = (id: string) => {
    const element = document.getElementById(id);
    if (!element) {
      return;
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  };

  const jumpToChapter = (chapter: Chapter) => {
    if (!learning) {
      return;
    }
    const segmentIds = new Set(chapter.evidence.map((item) => item.segment_id));
    const target = learning.cards.find((card) =>
      card.evidence.some((item) => segmentIds.has(item.segment_id)),
    );
    const element = document.getElementById(target ? `card-${target.id}` : "cards");
    if (!element) {
      return;
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  };

  const availableKbs = useMemo(
    () => allKbs.filter((kb) => !memberships.some((member) => member.id === kb.id)),
    [allKbs, memberships],
  );

  if (loading) {
    return <DetailSkeleton />;
  }

  if (pageError || !learning) {
    return (
      <div className="empty">
        <h2>无法打开视频</h2>
        <p>{pageError ?? "视频数据不完整，请稍后重试。"}</p>
        <div className="row">
          <button type="button" className="btn" onClick={() => void load()}>
            重试
          </button>
          <Link className="btn btn-ghost" to="/videos">
            返回视频库
          </Link>
        </div>
      </div>
    );
  }

  const latestTrack = tracks?.[0] ?? null;
  const segmentCount = latestTrack?.segment_count ?? 0;
  const hasSubtitle = (tracks?.length ?? 0) > 0;
  const analyzing =
    jobActive || (!learning.analysis && (listStatus === "queued" || listStatus === "processing"));
  const failed =
    job?.status === "failed" || (!jobActive && !learning.analysis && listStatus === "failed");
  const quick = learning.quick_summary;
  const detailed = learning.detailed_summary;
  const cards = learning.cards;
  const currentStageIndex = job?.stage ? STAGE_ORDER.indexOf(job.stage) : -1;
  const duration = detailed.chapters.length
    ? Math.max(...detailed.chapters.map((chapter) => chapter.end_seconds))
    : null;

  return (
    <div>
      <header className="page-head">
        <nav className="crumbs" aria-label="面包屑">
          <Link to="/videos">视频库</Link>
          <ChevronIcon />
          <span>{learning.video.title}</span>
        </nav>

        <h1 className="h1">{learning.video.title}</h1>

        <div className="vrow-meta">
          <span>{partLabel(learning.video.part_number)}</span>
          <span>{segmentCount > 0 ? `${segmentCount} 段字幕` : "尚无字幕"}</span>
          {duration ? <span>约 {formatClock(duration)}</span> : null}
          <a
            className="row"
            style={{ gap: "0.25rem", color: "var(--accent-ink)" }}
            href={learning.video.original_url}
            target="_blank"
            rel="noreferrer"
          >
            原始视频
            <ExternalIcon />
          </a>
        </div>

        {learning.analysis && (
          <div className="row-wrap" style={{ marginTop: "0.25rem" }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                download(
                  `${learning.video.title}.md`,
                  toMarkdown(learning),
                  "text/markdown;charset=utf-8",
                )
              }
            >
              <DownloadIcon />
              导出 Markdown
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                download(
                  `${learning.video.title}.json`,
                  JSON.stringify(learning, null, 2),
                  "application/json;charset=utf-8",
                )
              }
            >
              <DownloadIcon />
              导出 JSON
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void startAnalysis()}
              disabled={busy || analyzing}
            >
              <RefreshIcon />
              重新解析
            </button>
          </div>
        )}
      </header>

      <ErrorBar message={kbError} onDismiss={() => setKbError(null)} />
      <NoticeBar message={kbNotice} onDismiss={() => setKbNotice(null)} />
      <ErrorBar message={actionError} onDismiss={() => setActionError(null)} />

      <div className="detail">
        <div className="detail-main">
          {analyzing && (
            <section className="job" aria-live="polite">
              <div className="row">
                <h2 className="h2">正在解析这个视频</h2>
                <span className="spacer" />
                <span className="inline-note">
                  {typeof job?.progress === "number"
                    ? `约 ${Math.round(job.progress * 100)}%`
                    : "进度准备中"}
                  {job ? ` · 已用时 ${formatElapsed(elapsedSeconds)}` : ""}
                </span>
              </div>
              <div
                className="progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  typeof job?.progress === "number" ? Math.round(job.progress * 100) : undefined
                }
              >
                <span
                  style={{
                    transform: `scaleX(${
                      typeof job?.progress === "number" ? Math.max(0.04, job.progress) : 0.04
                    })`,
                  }}
                />
              </div>
              <ul className="job-stages">
                {STAGE_ORDER.map((stage, index) => (
                  <li
                    key={stage}
                    className={`job-stage${
                      index < currentStageIndex
                        ? " is-done"
                        : index === currentStageIndex
                          ? " is-current"
                          : ""
                    }`}
                  >
                    {STAGE_LABELS[stage]}
                  </li>
                ))}
              </ul>
              <p className="inline-note">全程只用已入库的字幕片段，结果会带证据。</p>
            </section>
          )}

          {!analyzing && failed && (
            <section className="job" role="alert">
              <h2 className="h2">解析没有完成</h2>
              <p className="job-error">{friendlyError(job)}</p>
              {job?.error?.code && <p className="inline-note">错误代码：{job.error.code}</p>}
              <div className="row">
                {job && job.attempts < job.max_attempts ? (
                  <button type="button" className="btn" onClick={() => void retry()} disabled={busy}>
                    {busy ? "正在重试" : "重试"}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void startAnalysis()}
                    disabled={busy}
                  >
                    {busy ? "正在创建" : "重新解析"}
                  </button>
                )}
              </div>
            </section>
          )}

          {!analyzing && !failed && !learning.analysis && (
            <section className="job">
              <h2 className="h2">
                {hasSubtitle ? "还没有解析这个视频" : "这个视频还没有字幕"}
              </h2>
              <p className="inline-note">
                {hasSubtitle
                  ? "从字幕里整理速览、章节和要点卡片，通常需要几十秒。每张卡片都会保留可回跳的字幕证据。"
                  : "在 B 站视频页用插件保存字幕后，再回到这里开始解析。"}
              </p>
              {hasSubtitle && (
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void startAnalysis()}
                    disabled={busy}
                  >
                    {busy ? "正在创建" : "开始解析"}
                  </button>
                </div>
              )}
            </section>
          )}

          {!analyzing && !failed && learning.analysis && (
            <>
              {quick && (
                <section className="block" id="quick">
                  <div className="block-head">
                    <h2 className="h2">速览</h2>
                  </div>
                  <div className="quick">
                    <p className="quick-headline">{quick.headline}</p>
                    {quick.bullets.length > 0 && (
                      <ul className="quick-bullets">
                        {quick.bullets.map((bullet) => (
                          <li key={bullet}>{bullet}</li>
                        ))}
                      </ul>
                    )}
                    {quick.key_terms.length > 0 && (
                      <div className="row-wrap">
                        {quick.key_terms.map((term) => (
                          <span className="tag" key={term}>
                            {term}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              )}

              <section className="block" id="chapters">
                <div className="block-head">
                  <h2 className="h2">章节</h2>
                  <span className="block-count">{detailed.chapters.length} 节</span>
                </div>
                {detailed.overview && (
                  <p className="lede" style={{ marginBottom: "1rem" }}>
                    {detailed.overview}
                  </p>
                )}
                {detailed.chapters.length > 0 ? (
                  <ol className="chapters">
                    {detailed.chapters.map((chapter) => (
                      <li className="chapter" key={chapter.index}>
                        <span className="chapter-time mono">
                          {formatClock(chapter.start_seconds)}
                        </span>
                        <div>
                          <button
                            type="button"
                            className="chapter-title"
                            onClick={() => jumpToChapter(chapter)}
                            title="跳到相关卡片"
                          >
                            {chapter.title}
                          </button>
                          <p className="chapter-summary">{chapter.summary}</p>
                          <a
                            className="quote-meta"
                            href={originalUrlAt(learning.video.original_url, chapter.start_seconds)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <ExternalIcon />
                            在 B 站打开这一段
                          </a>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="muted">这次解析没有生成可展示的章节。</p>
                )}
              </section>

              <section className="block" id="cards">
                <div className="block-head">
                  <h2 className="h2">要点卡片</h2>
                  <span className="block-count">{cards.length} 张</span>
                </div>
                {cards.length === 0 ? (
                  <p className="muted">暂时没有可展示的卡片，可能都已被隐藏。</p>
                ) : (
                  <div className="notes">
                    {cards.map((card) => (
                      <CardNote
                        key={card.id}
                        card={card}
                        videoUrl={learning.video.original_url}
                        onStar={(item) => void toggleStar(item)}
                        onHide={(item) => void hideCard(item)}
                        onEdit={openEdit}
                        onEvidence={openDrawer}
                      />
                    ))}
                  </div>
                )}
              </section>

              {learning.warnings.length > 0 && (
                <details className="block">
                  <summary className="inline-note" style={{ cursor: "pointer" }}>
                    有 {learning.warnings.length} 条内容因证据不足被忽略
                  </summary>
                  <ul className="stack" style={{ marginTop: "0.75rem" }}>
                    {learning.warnings.map((warning) => (
                      <li className="inline-note" key={warning}>
                        {warning}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <section className="block" id="qa">
                <QaPanel scope={{ type: "video", ids: [videoId] }} title="问这个视频" />
              </section>
            </>
          )}
        </div>

        <aside className="detail-side">
          <div className="panel">
            <p className="panel-title">知识库</p>
            {memberships.length > 0 ? (
              <div className="row-wrap" style={{ marginBottom: "0.75rem" }}>
                {memberships.map((kb) => (
                  <Link className="tag is-active" key={kb.id} to={`/knowledge/${kb.id}`}>
                    {kb.name}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="inline-note" style={{ marginBottom: "0.75rem" }}>
                还没有加入任何知识库。
              </p>
            )}

            {allKbs.length > 0 && (
              <div className="menu">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setKbMenuOpen((value) => !value)}
                  aria-expanded={kbMenuOpen}
                >
                  <PlusIcon />
                  加入知识库
                </button>
                {kbMenuOpen && (
                  <div className="menu-list">
                    {availableKbs.length === 0 ? (
                      <p className="inline-note" style={{ padding: "0.5rem 0.625rem" }}>
                        已经加入所有知识库。
                      </p>
                    ) : (
                      availableKbs.map((kb) => (
                        <button
                          type="button"
                          className="menu-item"
                          key={kb.id}
                          onClick={() => void addToKb(kb)}
                          disabled={kbBusy === kb.id}
                        >
                          <span>{kb.name}</span>
                          <span className="spacer" />
                          <span className="muted">
                            {kbBusy === kb.id ? "正在加入" : `${kb.video_count} 个视频`}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {learning.analysis && (
            <div className="panel">
              <p className="panel-title">本页</p>
              <div className="stack" style={{ gap: "0.25rem" }}>
                {quick && (
                  <button type="button" className="menu-item" onClick={() => scrollTo("quick")}>
                    速览
                  </button>
                )}
                <button type="button" className="menu-item" onClick={() => scrollTo("chapters")}>
                  章节
                </button>
                <button type="button" className="menu-item" onClick={() => scrollTo("cards")}>
                  要点卡片
                </button>
                <button type="button" className="menu-item" onClick={() => scrollTo("qa")}>
                  提问
                </button>
              </div>
            </div>
          )}

          <div className="panel">
            <p className="panel-title">解析信息</p>
            <dl className="kv">
              <div>
                <dt>字幕</dt>
                <dd>{latestTrack ? `${latestTrack.file_name}` : "无"}</dd>
              </div>
              <div>
                <dt>片段</dt>
                <dd>{segmentCount} 段</dd>
              </div>
              {learning.analysis && (
                <>
                  <div>
                    <dt>模型</dt>
                    <dd>{learning.analysis.model}</dd>
                  </div>
                  <div>
                    <dt>流水线</dt>
                    <dd>{learning.analysis.pipeline_version}</dd>
                  </div>
                  <div>
                    <dt>发布于</dt>
                    <dd>
                      {new Date(
                        learning.analysis.published_at ?? learning.analysis.created_at,
                      ).toLocaleString("zh-CN", { hour12: false })}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </div>
        </aside>
      </div>

      <EvidenceDrawer
        card={drawerCard}
        video={learning.video}
        open={drawerOpen}
        onClose={closeDrawer}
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
