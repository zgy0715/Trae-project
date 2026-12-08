import { useCallback, useEffect, useRef, useState } from "react";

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
import { EvidenceDrawer } from "../components/EvidenceDrawer";
import { QaPanel } from "../components/QaPanel";
import { Reveal } from "../components/Reveal";
import { DetailSkeleton } from "../components/Skeleton";
import {
  errorMessage,
  formatElapsed,
  formatRange,
  newIdempotencyKey,
  partLabel,
} from "../lib/format";
import { forgetHiddenCard, rememberHiddenCard } from "../lib/hidden-cards";
import { useNow, useVisibleInterval } from "../lib/use-visible-interval";
import { Link } from "../router";

const STAGE_LABELS: Record<JobStage, string> = {
  loading_transcript: "读取字幕",
  quick: "生成快速总结",
  detailed: "生成详细总结与章节",
  cards: "提取知识卡片",
  validating: "校验字幕证据",
};

const CARD_TYPE_LABELS: Record<LearningCard["type"], string> = {
  fact: "事实",
  concept: "概念",
  method: "方法",
  pitfall: "易错",
};

const ERROR_LABELS: Record<string, string> = {
  LLM_NOT_CONFIGURED: "尚未配置模型密钥。请在 server/.env 设置 DEEPSEEK_API_KEY 后重新分析。",
  LLM_TIMEOUT: "模型响应超时，可以重试一次。",
  LLM_HTTP_ERROR: "模型服务暂时不可用，请稍后重试。",
  JSON_INVALID: "模型输出格式异常，自动修复一次后仍然失败。",
  EVIDENCE_INVALID: "生成的章节或卡片证据不足，本次结果没有发布。",
  TRANSCRIPT_TOO_LONG: "字幕超过 2 万字，请拆分视频或使用较短分 P。",
  SUBTITLE_NOT_FOUND: "这个视频还没有可用字幕。",
  INTERNAL_ERROR: "分析任务遇到未预期错误，请重试。",
};

function friendlyError(job: JobInfo | null): string {
  if (!job?.error) {
    return "分析任务没有完成，请重试。";
  }
  return ERROR_LABELS[job.error.code] ?? job.error.message;
}

interface KnowledgeCardViewProps {
  card: LearningCard;
  onOpen: (card: LearningCard) => void;
  onStar: (card: LearningCard) => void;
  onHide: (card: LearningCard) => void;
}

function KnowledgeCardView({ card, onOpen, onStar, onHide }: KnowledgeCardViewProps) {
  const shownEvidence = card.evidence.slice(0, 2);
  const extraEvidence = card.evidence.length - shownEvidence.length;
  return (
    <article
      className="knowledge-card"
      id={`card-${card.id}`}
      onClick={() => onOpen(card)}
    >
      <div className="knowledge-card-top">
        <span className="card-type">{CARD_TYPE_LABELS[card.type]}</span>
        <div className="card-actions">
          <button
            type="button"
            className={`icon-btn${card.starred ? " is-starred" : ""}`}
            aria-label={card.starred ? "取消收藏" : "收藏这张卡片"}
            aria-pressed={card.starred}
            title={card.starred ? "取消收藏" : "收藏"}
            onClick={(event) => {
              event.stopPropagation();
              onStar(card);
            }}
          >
            {card.starred ? "★" : "☆"}
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={(event) => {
              event.stopPropagation();
              onHide(card);
            }}
          >
            隐藏
          </button>
        </div>
      </div>

      <h3>{card.user_title ?? card.title}</h3>
      <p className="card-explanation">{card.user_explanation ?? card.explanation}</p>
      {card.user_note && <p className="card-note">备注：{card.user_note}</p>}

      <div className="card-foot">
        <div className="evidence-chips">
          {shownEvidence.map((segment) => (
            <span className="evidence-chip" key={segment.segment_id}>
              {formatRange(segment.start_seconds, segment.end_seconds)}
            </span>
          ))}
          {extraEvidence > 0 && <span className="evidence-chip">+{extraEvidence}</span>}
        </div>
        <button
          type="button"
          className="card-open"
          onClick={(event) => {
            event.stopPropagation();
            onOpen(card);
          }}
        >
          查看证据
        </button>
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
  const [allKbs, setAllKbs] = useState<KnowledgeBaseSummary[]>([]);
  const [memberships, setMemberships] = useState<KnowledgeBaseSummary[]>([]);
  const [kbBusy, setKbBusy] = useState<string | null>(null);
  const [kbNotice, setKbNotice] = useState<string | null>(null);
  const [kbError, setKbError] = useState<string | null>(null);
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
      const [all, mine] = await Promise.all([
        listKnowledgeBases(),
        listKnowledgeBases(videoId),
      ]);
      setAllKbs(all.items);
      setMemberships(mine.items);
    } catch {
      // 知识库信息不阻塞视频学习内容。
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
  useVisibleInterval(() => void poll(), 2000, polling);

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
    }, 240);
  }, []);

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
    element.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
    if (target) {
      element.classList.add("is-target");
      window.setTimeout(() => element.classList.remove("is-target"), 1600);
    }
  };

  if (loading) {
    return <DetailSkeleton />;
  }

  if (pageError || !learning) {
    return (
      <section className="state-panel is-error">
        <h1 className="state-title">无法打开视频</h1>
        <p>{pageError ?? "视频数据不完整，请稍后重试。"}</p>
        <div className="state-actions">
          <button type="button" className="btn" onClick={() => void load()}>
            重试
          </button>
          <Link className="btn btn-secondary" to="/">
            返回视频库
          </Link>
        </div>
      </section>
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

  return (
    <div>
      <div className="page-head">
        <nav className="breadcrumb" aria-label="面包屑">
          <Link to="/">视频库</Link>
          <span aria-hidden="true"> / </span>
          <span>{learning.video.title}</span>
        </nav>
        <h1 className="display">{learning.video.title}</h1>
        <div className="meta-row">
          <span>{partLabel(learning.video.part_number)}</span>
          <span>{segmentCount > 0 ? `${segmentCount} 段字幕` : "尚无字幕"}</span>
          <a href={learning.video.original_url} target="_blank" rel="noreferrer">
            原始视频
          </a>
        </div>
      </div>

      <div className="kb-membership-row">
        {memberships.length > 0 && (
          <div className="chips">
            {memberships.map((kb) => (
              <span className="chip" key={kb.id}>
                已在「{kb.name}」中
              </span>
            ))}
          </div>
        )}
        <details className="kb-add-menu">
          <summary className="btn btn-secondary btn-small">加入知识库</summary>
          <div className="kb-add-panel">
            {allKbs.length === 0 ? (
              <p className="fineprint">
                还没有知识库。<Link to="/knowledge">去创建一个</Link>
              </p>
            ) : (
              allKbs
                .filter((kb) => !memberships.some((member) => member.id === kb.id))
                .map((kb) => (
                  <button
                    type="button"
                    className="kb-add-option"
                    key={kb.id}
                    onClick={() => void addToKb(kb)}
                    disabled={kbBusy === kb.id}
                  >
                    <span>{kb.name}</span>
                    <span className="fineprint">
                      {kbBusy === kb.id ? "正在加入" : `${kb.video_count} 个视频`}
                    </span>
                  </button>
                ))
            )}
            {allKbs.length > 0 &&
              allKbs.every((kb) => memberships.some((member) => member.id === kb.id)) && (
                <p className="fineprint">已经加入所有知识库。</p>
              )}
          </div>
        </details>
      </div>

      <ErrorBar message={kbError} onDismiss={() => setKbError(null)} />
      <NoticeBar message={kbNotice} />

      <ErrorBar message={actionError} onDismiss={() => setActionError(null)} />

      {analyzing && (
        <Reveal>
          <section className="state-panel" aria-live="polite">
            <h2>正在分析这节视频</h2>
            <p>
              {job?.stage
                ? STAGE_LABELS[job.stage]
                : "排队等待 Worker 领取任务"}
            </p>
            <div
              className={`progress${typeof job?.progress === "number" ? "" : " is-indeterminate"}`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                typeof job?.progress === "number" ? Math.round(job.progress * 100) : undefined
              }
            >
              {typeof job?.progress === "number" ? (
                <span style={{ width: `${Math.max(4, Math.round(job.progress * 100))}%` }} />
              ) : (
                <span />
              )}
            </div>
            <div className="state-meta">
              <span>
                {typeof job?.progress === "number"
                  ? `约 ${Math.round(job.progress * 100)}%`
                  : "进度准备中"}
              </span>
              {job && <span>已用时 {formatElapsed(elapsedSeconds)}</span>}
            </div>
          </section>
        </Reveal>
      )}

      {!analyzing && failed && (
        <Reveal>
          <section className="state-panel is-error">
            <h2>分析没有完成</h2>
            <p>{friendlyError(job)}</p>
            {job?.error?.code && (
              <p className="error-code">错误代码：{job.error.code}</p>
            )}
            <div className="state-actions">
              {job && job.attempts < job.max_attempts ? (
                <button type="button" className="btn" onClick={() => void retry()} disabled={busy}>
                  {busy ? "正在重试" : "重试"}
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => void startAnalysis()} disabled={busy}>
                  {busy ? "正在创建" : "重新分析"}
                </button>
              )}
              <Link className="btn btn-secondary" to="/">
                返回视频库
              </Link>
            </div>
          </section>
        </Reveal>
      )}

      {!analyzing && !failed && !learning.analysis && (
        <Reveal>
          {hasSubtitle ? (
            <section className="state-panel">
              <h2>还没有生成学习结果</h2>
              <p>
                从字幕中整理快速总结、详细章节和知识卡片，通常需要几十秒。
                每张卡片都会保留可回跳的字幕证据。
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => void startAnalysis()}
                disabled={busy}
              >
                {busy ? "正在创建" : "开始分析"}
              </button>
            </section>
          ) : (
            <section className="state-panel">
              <h2>这个视频还没有字幕</h2>
              <p>在 B 站视频页用扩展保存字幕后，再回到这里开始分析。</p>
              <Link className="btn btn-secondary" to="/">
                返回视频库
              </Link>
            </section>
          )}
        </Reveal>
      )}

      {!analyzing && !failed && learning.analysis && (
        <>
          {quick && (
            <Reveal index={0}>
              <section className="summary-card" aria-labelledby="quick-title">
                <h2 id="quick-title">快速总结</h2>
                <p className="summary-headline">{quick.headline}</p>
                {quick.bullets.length > 0 && (
                  <ul className="summary-bullets">
                    {quick.bullets.map((bullet) => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                )}
                {quick.key_terms.length > 0 && (
                  <div className="chips">
                    {quick.key_terms.map((term) => (
                      <span className="chip" key={term}>
                        {term}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            </Reveal>
          )}

          <Reveal index={1}>
            <section className="detail-section" aria-labelledby="detailed-title">
              <h2 className="section-title" id="detailed-title">
                详细总结
              </h2>
              {detailed.overview && <p className="overview">{detailed.overview}</p>}
              {detailed.chapters.length > 0 ? (
                <ol className="timeline">
                  {detailed.chapters.map((chapter) => (
                    <li className="timeline-item" key={chapter.index}>
                      <span className="timeline-dot" aria-hidden="true" />
                      <div className="timeline-body">
                        <button
                          type="button"
                          className="timeline-title"
                          onClick={() => jumpToChapter(chapter)}
                        >
                          {chapter.title}
                        </button>
                        <span className="timeline-time">
                          {formatRange(chapter.start_seconds, chapter.end_seconds)}
                        </span>
                        <p>{chapter.summary}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted">这次分析没有生成可展示的章节。</p>
              )}
            </section>
          </Reveal>

          <Reveal index={2}>
            <section className="detail-section" id="cards" aria-labelledby="cards-title">
              <h2 className="section-title" id="cards-title">
                知识卡片
              </h2>
              {cards.length === 0 ? (
                <p className="muted">暂时没有可展示的卡片，可能都已被隐藏。</p>
              ) : (
                <div className={`cards-grid${cards.length === 1 ? " is-single" : ""}`}>
                  {cards.map((card, index) => (
                    <Reveal key={card.id} index={index} className="card-shell">
                      <KnowledgeCardView
                        card={card}
                        onOpen={openDrawer}
                        onStar={(item) => void toggleStar(item)}
                        onHide={(item) => void hideCard(item)}
                      />
                    </Reveal>
                  ))}
                </div>
              )}
            </section>
          </Reveal>

          {learning.warnings.length > 0 && (
            <details className="warnings">
              <summary>有 {learning.warnings.length} 条内容因证据不足被忽略</summary>
              <ul>
                {learning.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </details>
          )}

          <Reveal index={3}>
            <QaPanel scope={{ type: "video", ids: [videoId] }} title="问这节视频" />
          </Reveal>
        </>
      )}

      <EvidenceDrawer
        card={drawerCard}
        video={learning.video}
        open={drawerOpen}
        onClose={closeDrawer}
      />
    </div>
  );
}
