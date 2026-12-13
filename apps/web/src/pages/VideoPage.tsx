import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  AnalysisStatus,
  Chapter,
  JobInfo,
  JobStage,
  KnowledgeBaseSummary,
  LearningCard,
  LearningResult,
  VideoProgress,
} from "@knowflow/contracts";

import {
  ApiRequestError,
  addVideoToKnowledgeBase,
  getKnowledgeBase,
  createAnalysis,
  addToWatchlist,
  getJob,
  getLearning,
  getVideoProgress,
  getWatchlist,
  removeFromWatchlist,
  listKnowledgeBases,
  listTranscripts,
  getVideoState,
  patchCard,
  patchVideo,
  retryJob,
  type SubtitleTrackInfo,
} from "../api";
import { ErrorBar, NoticeBar } from "../components/Bars";
import { CardEditorDialog } from "../components/CardEditorDialog";
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { QaWorkbench } from "../components/QaWorkbench";
import { DetailSkeleton } from "../components/Skeleton";
import {
  ChatIcon,
  ChevronIcon,
  DownloadIcon,
  EditIcon,
  ExternalIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  StarIcon,
} from "../components/icons";
import {
  errorMessage,
  formatClock,
  formatDateTime,
  formatElapsed,
  formatRange,
  newIdempotencyKey,
  originalUrlAt,
  partLabel,
} from "../lib/format";
import { downloadCardImage, type CardImageInput } from "../lib/card-image";
import { cardTypeLabel, contentKindOf } from "../lib/content-kind";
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
  cards: "要点",
  validating: "证据校验",
};



const ERROR_LABELS: Record<string, string> = {
  LLM_NOT_CONFIGURED: "服务端还没有配置模型密钥。",
  LLM_TIMEOUT: "模型响应超时，可以再试一次。",
  LLM_UNREACHABLE: "连不上模型服务，请检查网络或代理。",
  LLM_RATE_LIMITED: "模型服务限流，请稍后再试。",
  LLM_UNAVAILABLE: "模型服务暂时不可用，可以再试一次。",
  LLM_AUTH_FAILED: "模型密钥无效或没有权限，请检查服务端配置。",
  LLM_INSUFFICIENT_BALANCE: "模型账户余额不足，请充值后再解析。",
  LLM_REQUEST_REJECTED: "模型服务拒绝了本次请求，请检查模型配置。",
  LLM_RESPONSE_INVALID: "模型返回的结构不合法，可以再试一次。",
  LLM_OUTPUT_TRUNCATED: "模型输出被长度上限截断，结果不完整；请重试，或拆成较短的分 P。",
  JSON_INVALID: "模型输出格式异常。",
  EVIDENCE_INVALID: "生成的章节或卡片证据不足，本次结果没有发布。",
  TRANSCRIPT_TOO_LONG: "字幕超过 5 万字，请换较短的视频。",
  SUBTITLE_NOT_FOUND: "这个视频还没有可用字幕。",
  DB_SCHEMA_OUTDATED: "服务端数据库版本落后，需要先执行数据库迁移。",
  WORKER_INTERRUPTED: "解析进程中断且已达到最大尝试次数，请重新解析。",
  INTERNAL_ERROR: "解析任务遇到未预期错误，请重试。",
};

function scrollToId(id: string): void {
  const element = document.getElementById(id);
  if (!element) {
    return;
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

function friendlyError(job: JobInfo | null): string {
  if (!job?.error) {
    return "解析任务没有完成，请重试。";
  }
  const label = ERROR_LABELS[job.error.code] ?? job.error.message;
  return `${label}（错误码 ${job.error.code}）`;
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

const SOURCE_LABELS: Record<string, string> = {
  uploaded_srt: "上传 SRT",
  uploaded_vtt: "上传 VTT",
  page_visible: "页面读取",
};

function toMarkdown(
  learning: LearningResult,
  track: SubtitleTrackInfo | null,
): string {
  const { video, quick_summary: quick, detailed_summary: detailed } = learning;
  const cards = [...learning.cards, ...(learning.saved_cards ?? [])];
  const lines: string[] = [`# ${video.title}`, ""];
  lines.push(`- 原始视频：${video.original_url}`);
  lines.push(`- 分 P：${partLabel(video.part_number)}`);
  if (track) {
    lines.push(
      `- 字幕：${SOURCE_LABELS[track.source_type] ?? track.source_type} · ${track.file_name} · ${track.segment_count} 段 · ${track.pipeline_version}`,
    );
  }
  if (learning.analysis) {
    lines.push(
      `- 解析时间：${new Date(learning.analysis.published_at ?? learning.analysis.created_at).toLocaleString("zh-CN")}`,
    );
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
        `### ${index + 1}. [${cardTypeLabel(contentKindOf(learning.video), card.type)}] ${card.user_title ?? card.title}`,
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
        lines.push(`> 证据 ${formatRange(segment.start_seconds, segment.end_seconds)}：${segment.text}`);
      });
      lines.push("");
    });
  }

  return lines.join("\n");
}

interface CardNoteProps {
  card: LearningCard;
  videoUrl: string;
  videoTitle: string;
  onStar: (card: LearningCard) => void;
  onHide: (card: LearningCard) => void;
  onEdit: (card: LearningCard) => void;
  onEvidence: (card: LearningCard) => void;
}

function cardImageInput(card: LearningCard, videoTitle: string): CardImageInput {
  const first = card.evidence[0];
  return {
    title: card.user_title ?? card.title,
    explanation: card.user_explanation ?? card.explanation,
    typeLabel: cardTypeLabel(contentKindOf({ title: videoTitle }), card.type),
    keyPoints: card.key_points,
    videoTitle,
    evidence: first
      ? {
          text: first.text,
          timeLabel: formatRange(first.start_seconds, first.end_seconds),
        }
      : null,
  };
}

function CardNote({
  card,
  videoUrl,
  videoTitle,
  onStar,
  onHide,
  onEdit,
  onEvidence,
}: CardNoteProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const first = card.evidence[0];
  const body = card.user_explanation ?? card.explanation;
  const long = body.length > 160;

  return (
    <article className="card" id={`card-${card.id}`}>
      <header className="card-head">
        <span className={`card-type is-${card.type}`}>{cardTypeLabel(contentKindOf({ title: videoTitle }), card.type)}</span>
        <span className="spacer" />
        <button
          type="button"
          className={`icon-btn${card.starred ? " is-on" : ""}`}
          aria-label={card.starred ? "取消收藏" : "收藏"}
          aria-pressed={card.starred}
          onClick={() => onStar(card)}
        >
          <StarIcon filled={card.starred} />
        </button>
        <button type="button" className="icon-btn" aria-label="编辑卡片" onClick={() => onEdit(card)}>
          <EditIcon />
        </button>
      </header>

      <h3 className="card-title">{card.user_title ?? card.title}</h3>
      <p className={`card-text${long && !expanded ? " is-clamped" : ""}`}>{body}</p>
      {long && (
        <button
          type="button"
          className="btn btn-quiet btn-sm card-expand"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "收起" : "展开全文"}
        </button>
      )}
      {card.user_note && <p className="card-note">备注：{card.user_note}</p>}

      <footer className="card-foot">
        {first && (
          <a
            className="evidence-chip"
            href={originalUrlAt(videoUrl, first.start_seconds)}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalIcon />
            {formatRange(first.start_seconds, first.end_seconds)}
          </a>
        )}
        {card.evidence.length > 1 && (
          <button type="button" className="evidence-chip" onClick={() => setOpen((value) => !value)}>
            {open ? "收起证据" : `+${card.evidence.length - 1} 段证据`}
          </button>
        )}
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => onEvidence(card)}>
          查看原话
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() =>
            void downloadCardImage(
              cardImageInput(card, videoTitle),
              card.user_title ?? card.title,
            ).catch(() => {
              window.alert("生成卡片图失败，请刷新后重试。");
            })
          }
        >
          <DownloadIcon />
          存为图片
        </button>
        <span className="spacer" />
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => onHide(card)}>
          隐藏
        </button>
      </footer>

      {open && (
        <div className="card-evidence">
          {card.evidence.map((segment) => (
            <a
              key={segment.segment_id}
              className="quote"
              href={originalUrlAt(videoUrl, segment.start_seconds)}
              target="_blank"
              rel="noreferrer"
            >
              <span className="mono">{formatRange(segment.start_seconds, segment.end_seconds)}</span>
              <span>{segment.text}</span>
            </a>
          ))}
        </div>
      )}
    </article>
  );
}

interface VideoPageProps {
  videoId: string;
  ownerId: string;
}

export function VideoPage({ videoId, ownerId }: VideoPageProps) {
  const [learning, setLearning] = useState<LearningResult | null>(null);
  const [tracks, setTracks] = useState<SubtitleTrackInfo[] | null>(null);
  const [progress, setProgress] = useState<VideoProgress | null>(null);
  const [watching, setWatching] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [listStatus, setListStatus] = useState<AnalysisStatus | null>(null);
  const [archivedAt, setArchivedAt] = useState<string | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drawerCard, setDrawerCard] = useState<LearningCard | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<LearningCard | null>(null);
  const [allKbs, setAllKbs] = useState<KnowledgeBaseSummary[]>([]);
  const [memberships, setMemberships] = useState<KnowledgeBaseSummary[]>([]);
  const [kbBusy, setKbBusy] = useState<string | null>(null);
  const [kbNotice, setKbNotice] = useState<string | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
  const [kbMenuOpen, setKbMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [related, setRelated] = useState<
    { id: string; title: string; kbName: string; partNumber: number | null }[]
  >([]);
  const [chapter, setChapter] = useState(0);
  const [analysisTab, setAnalysisTab] = useState<"quick" | "chapters" | "cards" | "qa">(
    "quick",
  );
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
      void getVideoProgress(videoId)
        .then(setProgress)
        .catch(() => setProgress(null));
      void getWatchlist()
        .then((data) => setWatching(data.items.some((item) => item.id === videoId)))
        .catch(() => setWatching(false));

      try {
        const item = await getVideoState(videoId);
        setListStatus(item?.analysis_status ?? null);
        setArchivedAt(item?.archived_at ?? null);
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
    let active = true;
    if (memberships.length === 0) {
      setRelated([]);
      return;
    }
    Promise.all(
      memberships.map((kb) =>
        getKnowledgeBase(kb.id)
          .then((detail) =>
            detail.videos
              .filter((item) => item.id !== videoId)
              .map((item) => ({
                id: item.id,
                title: item.title,
                kbName: kb.name,
                partNumber: item.part_number,
              })),
          )
          .catch(() => []),
      ),
    )
      .then((lists) => {
        if (active) {
          setRelated(lists.flat().slice(0, 8));
        }
      })
      .catch(() => {
        if (active) {
          setRelated([]);
        }
      });
    return () => {
      active = false;
    };
  }, [memberships, videoId]);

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
        const [item, learningData] = await Promise.all([
          getVideoState(videoId),
          getLearning(videoId),
        ]);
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
            saved_cards: previous.saved_cards?.map((card) =>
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
        ? {
            ...previous,
            cards: previous.cards.filter((item) => item.id !== card.id),
            saved_cards: previous.saved_cards?.filter((item) => item.id !== card.id),
          }
        : previous,
    );
    rememberHiddenCard(ownerId, { cardId: card.id, videoId, title: card.user_title ?? card.title });
    try {
      await patchCard(card.id, { status: "hidden" });
    } catch (caught) {
      forgetHiddenCard(ownerId, card.id);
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

  const openEdit = (card: LearningCard) => setEditing(card);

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
    let target = [...learning.cards, ...(learning.saved_cards ?? [])].find((card) =>
      card.evidence.some(
        (item) => seconds >= item.start_seconds - 0.5 && seconds <= item.end_seconds + 0.5,
      ),
    );
    if (!target) {
      let best: { card: LearningCard; distance: number } | null = null;
      for (const card of [...learning.cards, ...(learning.saved_cards ?? [])]) {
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
  const chapters = detailed.chapters;
  const duration = chapters.length
    ? Math.max(...chapters.map((item) => item.end_seconds))
    : 0;
  const activeChapter: Chapter | undefined = chapters[chapter] ?? chapters[0];
  const actionsDisabled = busy || analyzing;
  const reanalyze = () => {
    setMoreOpen(false);
    if (window.confirm("会重新调用模型，约 30–60 秒，覆盖当前结果")) {
      void startAnalysis();
    }
  };
  const toggleWatch = async () => {
    setWatchBusy(true);
    setWatchError(null);
    try {
      if (watching) {
        await removeFromWatchlist(videoId);
        setWatching(false);
      } else {
        await addToWatchlist(videoId);
        setWatching(true);
      }
    } catch (caught) {
      setWatchError(errorMessage(caught));
    } finally {
      setWatchBusy(false);
    }
  };
  const restoreArchived = async () => {
    setArchiveBusy(true);
    setActionError(null);
    try {
      const data = await patchVideo(videoId, false);
      setArchivedAt(data?.archived_at ?? null);
    } catch (caught) {
      setActionError(errorMessage(caught));
    } finally {
      setArchiveBusy(false);
    }
  };
  const openKbPanel = () => {
    setKbMenuOpen(true);
    const panel = document.getElementById("kb-panel");
    if (!panel) {
      return;
    }
    const rect = panel.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      panel.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  return (
    <div>
      {archivedAt && (
        <div className="banner" role="status" style={{ marginBottom: "1rem" }}>
          <span className="banner-text">
            这个视频已归档：只从视频库默认列表隐藏，字幕、分析和卡片都还在。
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void restoreArchived()}
            disabled={archiveBusy}
          >
            {archiveBusy ? "正在恢复…" : "恢复"}
          </button>
        </div>
      )}
      <header className="page-head">
        <nav className="crumbs" aria-label="面包屑">
          <Link to="/videos">视频库</Link>
          <ChevronIcon />
          <span>视频详情</span>
        </nav>

        <div className="page-head-row">
          <h1 className="h1 is-clamp-2" title={learning.video.title}>
            {learning.video.title}
          </h1>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-pressed={watching}
              onClick={() => void toggleWatch()}
              disabled={watchBusy}
            >
              {watchBusy ? "处理中" : watching ? "已在待看" : "加入待看"}
            </button>
            <Link className="btn btn-ghost btn-sm" to={`/videos/${videoId}/transcript`}>
              读字幕
            </Link>
            {learning.analysis && (
              <>
              {memberships.length === 0 && (
                <button
                  type="button"
                  className="btn btn-accent btn-sm"
                  onClick={openKbPanel}
                  disabled={actionsDisabled}
                >
                  <PlusIcon />
                  加入知识库
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  download(
                    `${learning.video.title}.md`,
                    toMarkdown(learning, latestTrack),
                    "text/markdown;charset=utf-8",
                  )
                }
                disabled={actionsDisabled}
              >
                <DownloadIcon />
                导出
              </button>
              <div className="menu is-float">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="更多操作"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((value) => !value)}
                  disabled={actionsDisabled}
                >
                  ⋯
                </button>
                {moreOpen && (
                  <div className="menu-list">
                    <button
                      type="button"
                      className="menu-item"
                      onClick={reanalyze}
                      disabled={actionsDisabled}
                    >
                      <RefreshIcon />
                      重新解析
                    </button>
                  </div>
                )}
              </div>
              </>
            )}
          </div>
        </div>

        <div className="meta-row">
          <span className="tag">{partLabel(learning.video.part_number)}</span>
          <span className="tag">{segmentCount > 0 ? `${segmentCount} 段字幕` : "尚无字幕"}</span>
          {duration > 0 && <span className="tag">{formatClock(duration)}</span>}
          {progress && progress.position_seconds >= 5 && (
            <a
              className="tag"
              href={originalUrlAt(learning.video.original_url, progress.position_seconds)}
              target="_blank"
              rel="noreferrer"
            >
              上次看到 {formatClock(progress.position_seconds)}
              <ExternalIcon />
            </a>
          )}
          <a
            className="tag"
            href={learning.video.original_url}
            target="_blank"
            rel="noreferrer"
          >
            原视频
            <ExternalIcon />
          </a>
        </div>

        {learning.analysis && (
          <p className="inline-note">
            解析于{" "}
            {formatDateTime(learning.analysis.published_at ?? learning.analysis.created_at)} ·{" "}
            {learning.analysis.model}
          </p>
        )}
      </header>

      <ErrorBar message={watchError} onDismiss={() => setWatchError(null)} />
      <ErrorBar message={kbError} onDismiss={() => setKbError(null)} />
      <NoticeBar message={kbNotice} onDismiss={() => setKbNotice(null)} />
      <ErrorBar message={actionError} onDismiss={() => setActionError(null)} />

      {analyzing && (
        <section className="lead" aria-live="polite">
          <div className="row">
            <h2 className="h2">正在解析</h2>
            <span className="spacer" />
            <span className="inline-note">
              {typeof job?.progress === "number" ? `${Math.round(job.progress * 100)}%` : "准备中"}
              {job ? ` · ${formatElapsed(elapsedSeconds)}` : ""}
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
        </section>
      )}

      {!analyzing && failed && (
        <section className="lead" role="alert">
          <h2 className="h2">解析没有完成</h2>
          <p className="job-error">{friendlyError(job)}</p>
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
        <section className="lead">
          <h2 className="h2">{hasSubtitle ? "还没有解析这个视频" : "这个视频还没有字幕"}</h2>
          <p className="inline-note">
            {hasSubtitle
              ? "从字幕里整理速览、章节和要点卡片，通常需要几十秒。每张卡片都会保留可回跳的字幕证据。"
              : "在 B 站视频页用插件读取字幕，读到后回到这里解析；没有字幕文件时，可在插件面板的「字幕」页上传 SRT/VTT。"}
          </p>
          {hasSubtitle ? (
            <div className="row">
              <button
                type="button"
                className="btn btn-lg"
                onClick={() => void startAnalysis()}
                disabled={busy}
              >
                {busy ? "正在创建" : "开始解析"}
              </button>
            </div>
          ) : (
            <div className="row row-wrap">
              <Link className="btn btn-sm" to="/settings">连接 B 站插件</Link>
              <a
                className="btn btn-ghost btn-sm"
                href={learning.video.original_url}
                target="_blank"
                rel="noreferrer"
              >
                打开 B 站视频
              </a>
              <Link className="btn btn-ghost btn-sm" to={`/videos/${videoId}/transcript`}>
                查看字幕页
              </Link>
            </div>
          )}
        </section>
      )}

      {!analyzing && !failed && learning.analysis && (
        <div className="detail">
          <nav className="detail-outline" aria-label="本页目录">
            <div className="outline-group">
              <p className="outline-title">本页</p>
              <button type="button" className="outline-link" onClick={() => scrollToId("quick")}>
                速览
              </button>
              <button type="button" className="outline-link" onClick={() => scrollToId("chapters")}>
                章节
              </button>
              <button type="button" className="outline-link" onClick={() => scrollToId("cards")}>
                要点
              </button>
              <button type="button" className="outline-link" onClick={() => scrollToId("qa")}>
                提问
              </button>
            </div>
          </nav>

          <div className="detail-main" data-mobile-tab={analysisTab}>
            <div className="mobile-analysis-tabs" role="tablist" aria-label="AI 解析">
              {(
                [
                  ["quick", "速览"],
                  ["chapters", "章节"],
                  ["cards", "卡片"],
                  ["qa", "问答"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={analysisTab === id}
                  className={`mobile-analysis-tab${analysisTab === id ? " is-active" : ""}`}
                  onClick={() => setAnalysisTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {quick && (
              <section className="lead analysis-section is-quick" id="quick">
                <h2 className="h2">速览</h2>
                <p className="lead-headline">{quick.headline}</p>
                {quick.bullets.length > 0 && (
                  <div className="quick-card">
                    <p className="quick-card-title">核心观点速览</p>
                    <ul className="lead-bullets">
                      {quick.bullets.map((bullet) => (
                        <li key={bullet}>{bullet}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {quick.key_terms.length > 0 && (
                  <div className="row-wrap">
                    {quick.key_terms.map((term) => (
                      <Link
                        className="tag"
                        key={term}
                        to={`/videos/${videoId}/transcript?q=${encodeURIComponent(term)}`}
                      >
                        {term}
                      </Link>
                    ))}
                  </div>
                )}
                {detailed.overview && (
                  <div className="quick-overview">
                    <p className="quick-overview-title">完整解析</p>
                    <p>{detailed.overview}</p>
                  </div>
                )}
              </section>
            )}

            {chapters.length > 0 && (
              <section className="block analysis-section is-chapters" id="chapters">
                <div className="block-head">
                  <h2 className="h2">章节</h2>
                  <span className="block-count">{chapters.length} 节</span>
                </div>

                <div className="timeline" role="tablist" aria-label="章节">
                  {chapters.map((item, index) => {
                    const width = duration
                      ? Math.max(6, ((item.end_seconds - item.start_seconds) / duration) * 100)
                      : 100 / chapters.length;
                    const label = `${item.title} · ${formatRange(item.start_seconds, item.end_seconds)}`;
                    return (
                      <button
                        key={item.index}
                        type="button"
                        role="tab"
                        aria-selected={index === chapter}
                        aria-label={label}
                        className={`timeline-seg${index === chapter ? " is-active" : ""}`}
                        style={{ width: `${width}%` }}
                        onClick={() => setChapter(index)}
                        title={label}
                      >
                        <span className="timeline-time mono">
                          {formatClock(item.start_seconds)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {activeChapter && (
                  <div className="chapter-card" key={activeChapter.index}>
                    <h3 className="chapter-title">{activeChapter.title}</h3>
                    <div className="row chapter-meta">
                      <span className="mono muted">
                        {formatRange(activeChapter.start_seconds, activeChapter.end_seconds)}
                      </span>
                      <span className="spacer" />
                      <a
                        className="btn btn-ghost btn-sm"
                        href={originalUrlAt(
                          learning.video.original_url,
                          activeChapter.start_seconds,
                        )}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalIcon />
                        在 B 站打开这一段
                      </a>
                    </div>
                    <p className="chapter-summary">{activeChapter.summary}</p>
                  </div>
                )}

                <div className="chapter-list">
                  {chapters.map((item) => (
                    <a
                      className="chapter-item"
                      key={item.index}
                      href={originalUrlAt(
                        learning.video.original_url,
                        item.start_seconds,
                      )}
                      target="_blank"
                      rel="noreferrer"
                      title="在 B 站打开这一段"
                    >
                      <span className="chapter-item-time mono">
                        <PlayIcon />
                        {formatClock(item.start_seconds)}
                      </span>
                      <span className="chapter-item-body">
                        <strong>{item.title}</strong>
                        <span>{item.summary}</span>
                      </span>
                      <ExternalIcon />
                    </a>
                  ))}
                </div>
              </section>
            )}

            <section className="block analysis-section is-cards" id="cards">
              <div className="block-head">
                <h2 className="h2">要点</h2>
                <span className="block-count">{cards.length} 张</span>
              </div>
              {cards.length === 0 ? (
                <p className="muted">暂时没有可展示的卡片，可能都已被隐藏。</p>
              ) : (
                <div className="cards">
                  {cards.map((card) => (
                    <CardNote
                      key={card.id}
                      card={card}
                      videoUrl={learning.video.original_url}
                      videoTitle={learning.video.title}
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
              <details className="block analysis-section is-quick">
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

            {(learning.saved_cards?.length ?? 0) > 0 && (
              <section className="block analysis-section is-cards" id="saved-cards">
                <div className="block-head">
                  <h2 className="h2">之前保存的整理</h2>
                  <span className="block-count">{learning.saved_cards?.length} 张</span>
                </div>
                <p className="inline-note">
                  重新整理后，你的收藏、改写和笔记仍保留在这里，每张卡片都能查看原来的字幕。
                </p>
                <div className="cards">
                  {learning.saved_cards?.map((card) => (
                    <CardNote key={card.id} card={card} videoUrl={learning.video.original_url}
                      videoTitle={learning.video.title} onStar={(item) => void toggleStar(item)}
                      onHide={(item) => void hideCard(item)} onEdit={openEdit} onEvidence={openDrawer} />
                  ))}
                </div>
              </section>
            )}

            <section className="block analysis-section is-qa" id="qa">
              <QaWorkbench
                scope={{ type: "video", ids: [videoId] }}
                title="问这个视频"
                layout="stacked"
              />
            </section>

            <p className="analysis-disclaimer">
              内容由 AI 生成，请以引用字幕为准。
            </p>
          </div>

          <aside className="detail-side">
            <div className="panel" id="kb-panel">
              <p className="panel-title">知识库</p>
              {memberships.length > 0 ? (
                <div className="row-wrap" style={{ marginBottom: "0.75rem" }}>
                  {memberships.map((kb) => (
                    <Link className="tag is-active" key={kb.id} to={`/knowledge/${kb.id}`}>
                      {kb.name}
                    </Link>
                  ))}
                </div>
              ) : allKbs.length === 0 ? (
                <div className="stack" style={{ gap: "0.5rem", marginBottom: "0.75rem" }}>
                  <p className="inline-note">你还没有知识库</p>
                  <Link className="btn btn-ghost btn-sm" to="/knowledge">
                    去创建
                  </Link>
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

            {related.length > 0 && (
              <div className="panel">
                <p className="panel-title">同库的其他视频</p>
                <div className="related-list">
                  {related.map((item) => (
                    <Link className="related-item" key={item.id} to={`/videos/${item.id}`}>
                      <strong>{item.title}</strong>
                      <span>
                        {item.kbName}
                        {item.partNumber ? ` · 第 ${item.partNumber} P` : ""}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <details className="panel">
              <summary className="panel-title" style={{ cursor: "pointer", marginBottom: 0 }}>
                解析信息
              </summary>
              <dl className="kv" style={{ marginTop: "0.75rem" }}>
                <div>
                  <dt>字幕</dt>
                  <dd>{latestTrack ? latestTrack.file_name : "无"}</dd>
                </div>
                <div>
                  <dt>片段</dt>
                  <dd>{segmentCount} 段</dd>
                </div>
                <div>
                  <dt>模型</dt>
                  <dd>{learning.analysis?.model ?? "—"}</dd>
                </div>
                <div>
                  <dt>流水线</dt>
                  <dd>{learning.analysis?.pipeline_version ?? "—"}</dd>
                </div>
              </dl>
            </details>
          </aside>

          <div className="mobile-ask-bar">
            <button
              type="button"
              className="mobile-ask-pill"
              onClick={() => {
                setAnalysisTab("qa");
                window.requestAnimationFrame(() => {
                  scrollToId("qa");
                  document
                    .querySelector<HTMLInputElement>(".qa-workbench .qa-form input")
                    ?.focus({ preventScroll: true });
                });
              }}
            >
              <ChatIcon />
              <span>问这个视频…</span>
            </button>
          </div>
        </div>
      )}

      <EvidenceDrawer
        card={drawerCard}
        video={learning.video}
        open={drawerOpen}
        onClose={closeDrawer}
      />

      {editing && <CardEditorDialog key={editing.id} card={editing}
        onSaved={(updated) => updateCard(updated.id, updated)}
        onClose={() => setEditing(null)} />}
    </div>
  );
}
