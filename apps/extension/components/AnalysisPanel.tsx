import { useCallback, useEffect, useRef, useState } from "react";

import type {
  JobInfo,
  JobStage,
  LearningResult,
} from "@knowflow/contracts";

import {
  contextToPayload,
  trackToPayload,
  type ExtensionResponse,
} from "../lib/extension-auth";
import type { VideoContextSession } from "../lib/video-context-session";
import type { SubtitleDraftState } from "../lib/subtitles";
import { formatClock } from "../lib/format";
import { PanelQa } from "./PanelQa";
import { SaveToKnowledgeBase } from "./SaveToKnowledgeBase";
import { submitDraftAnalysis } from "../lib/analysis-submission";
import { styles } from "./panel-styles";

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

const ERROR_LABELS: Record<string, string> = {
  LLM_NOT_CONFIGURED: "服务端还没有配置模型密钥。",
  LLM_TIMEOUT: "模型响应超时，可以再试一次。",
  LLM_HTTP_ERROR: "模型服务暂时不可用。",
  JSON_INVALID: "模型输出格式异常。",
  LLM_OUTPUT_TRUNCATED: "模型输出被长度上限截断，结果不完整。",
  EVIDENCE_INVALID: "生成的章节或卡片证据不足，本次结果没有发布。",
  TRANSCRIPT_TOO_LONG: "字幕超过 5 万字，请换较短的视频。",
  SUBTITLE_NOT_FOUND: "这个视频还没有可用字幕。",
};

interface AnalysisPanelProps {
  session: VideoContextSession;
  draftState: SubtitleDraftState;
  connected: boolean;
  /** 递增即代表「读取并解析」已完成，自动开始一次分析。 */
  autoStartSignal?: number;
  onSeek: (seconds: number) => void;
  onGoSubtitle: () => void;
  onReadSubtitles: () => void;
  onAutoStartHandled: () => void;
}

function newIdempotencyKey(): string {
  return `ext:${crypto.randomUUID()}`;
}

export function AnalysisPanel({
  session,
  draftState,
  connected,
  autoStartSignal = 0,
  onSeek,
  onGoSubtitle,
  onReadSubtitles,
  onAutoStartHandled,
}: AnalysisPanelProps) {
  const [videoId, setVideoId] = useState<string | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [learning, setLearning] = useState<LearningResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"quick" | "chapters" | "cards" | "qa">("cards");
  const [expandedCards, setExpandedCards] = useState<Set<string>>(() => new Set());
  const mountedRef = useRef(true);
  const submissionPending = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const track = draftState.status === "ready" ? draftState.track : null;
  const unusable = track?.quality.status === "unusable";

  const runAnalysis = useCallback(async () => {
    const context = session.currentContext;
    if (!context || draftState.status !== "ready" || submissionPending.current) {
      return;
    }
    if (
      draftState.identity.generation !== session.generation ||
      draftState.identity.pageVideoKey !== context.pageVideoKey
    ) {
      setError("页面已经切换，这份字幕属于旧页面，请重新读取。");
      return;
    }
    submissionPending.current = true;
    setBusy(true);
    setError(null);
    try {
      const token = session.captureAsyncToken();
      const result = await submitDraftAnalysis({
        context: contextToPayload(context),
        track: trackToPayload(draftState.track, draftState.fileName),
        idempotencyKey: newIdempotencyKey(),
      }, async (message) => browser.runtime.sendMessage(message) as Promise<ExtensionResponse>,
      () => mountedRef.current && session.isAsyncResultCurrent(token));
      if (!result) return;
      setVideoId(result.videoId);
      setLearning(null);
      await pollJob(result.jobId, result.videoId);
    } catch (caught) {
      if (mountedRef.current) {
        setError(caught instanceof Error ? caught.message : "解析失败");
      }
    } finally {
      submissionPending.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [draftState, session]);

  const autoStartHandled = useRef(0);
  useEffect(() => {
    if (!autoStartSignal || autoStartSignal === autoStartHandled.current) {
      return;
    }
    if (draftState.status !== "ready" || !connected) {
      return;
    }
    autoStartHandled.current = autoStartSignal;
    onAutoStartHandled();
    void runAnalysis();
  }, [autoStartSignal, connected, draftState, runAnalysis, onAutoStartHandled]);

  const pollJob = async (jobId: string, targetVideoId: string) => {
    // 自动连播切走后，旧页面的轮询必须停下，不能把结果回填到新页面。
    const generation = session.generation;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = (await browser.runtime.sendMessage({
        type: "GET_JOB",
        requestId: crypto.randomUUID(),
        jobId,
      })) as ExtensionResponse;
      if (!mountedRef.current || session.generation !== generation) {
        return;
      }
      if (!response.ok) {
        setError(response.error?.message ?? "进度暂时没能读取，请稍后重新打开面板。");
        return;
      }
      const data = response.data as JobInfo;
      setJob(data);
      if (data.status === "succeeded") {
        const result = (await browser.runtime.sendMessage({
          type: "GET_LEARNING",
          requestId: crypto.randomUUID(),
          videoId: targetVideoId,
        })) as ExtensionResponse;
        if (mountedRef.current && session.generation === generation && result.ok) {
          setLearning(result.data as LearningResult);
          setJob(null);
        }
        return;
      }
      if (data.status === "failed") {
        setError(
          ERROR_LABELS[data.error?.code ?? ""] ?? data.error?.message ?? "解析没有完成。",
        );
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
    }
    setError("解析超时，请稍后在 Web 控制台查看结果。");
  };

  // 面板重开/切页签时恢复已有结果：先按 video_key 查有没有建档，再读已发布结果或续跑任务。
  useEffect(() => {
    if (!connected || autoStartSignal || submissionPending.current) {
      return;
    }
    const videoKey = session.currentContext?.pageVideoKey;
    if (!videoKey) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const response = (await browser.runtime.sendMessage({
        type: "GET_VIDEO_STATE",
        requestId: crypto.randomUUID(),
        videoKey,
      })) as ExtensionResponse;
      if (cancelled || !mountedRef.current || !response.ok) {
        return;
      }
      const state = response.data as {
        videoId: string | null;
        analysisStatus: string;
        activeJobId: string | null;
      };
      if (!state.videoId) {
        return;
      }
      setVideoId(state.videoId);
      if (state.activeJobId) {
        void pollJob(state.activeJobId, state.videoId);
        return;
      }
      if (state.analysisStatus === "succeeded") {
        const result = (await browser.runtime.sendMessage({
          type: "GET_LEARNING",
          requestId: crypto.randomUUID(),
          videoId: state.videoId,
        })) as ExtensionResponse;
        if (!cancelled && mountedRef.current && result.ok) {
          setLearning(result.data as LearningResult);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connected, session, session.currentContext?.pageVideoKey]);

  if (!connected) {
    return (
      <div style={styles.body}>
        <p style={styles.note}>扩展还没有配对。先在「字幕」页填入 Web 设置里生成的一次性配对码。</p>
        <button type="button" style={styles.secondary} onClick={onGoSubtitle}>
          去配对
        </button>
      </div>
    );
  }

  if (!track && !learning && !job && !busy) {
    return (
      <div style={styles.body}>
        <p style={styles.note}>
          先读取这个视频的字幕，就能整理总结、章节和要点，也能查看每条结论的原话。
        </p>
        <button type="button" style={styles.primary} onClick={onReadSubtitles}>
          读取并整理
        </button>
        <button type="button" style={styles.quiet} onClick={onGoSubtitle}>
          上传 SRT / VTT 字幕
        </button>
      </div>
    );
  }

  const analyzing = busy || job?.status === "queued" || job?.status === "processing";
  const currentStage = job?.stage ? STAGE_ORDER.indexOf(job.stage) : -1;

  return (
    <div style={styles.body}>
      {!learning && (
        <div style={styles.block}>
          <button
            type="button"
            style={styles.primary}
            onClick={() => { if (track) void runAnalysis(); else onReadSubtitles(); }}
            disabled={busy || analyzing || unusable}
          >
            {analyzing ? "正在解析…" : videoId ? "重新解析这个视频" : "一键解析这个视频"}
          </button>
          {unusable && (
            <p style={styles.errorText}>这份字幕质量不可用，不能作为证据解析。</p>
          )}
          <p style={styles.note}>
            只用这份字幕里的片段生成结论，每条结论都能点回原视频的那一刻。
          </p>
        </div>
      )}

      {analyzing && (
        <div style={styles.box}>
          <div style={styles.blockHead}>
            <span style={styles.blockTitle}>
              {job?.stage ? STAGE_LABELS[job.stage] : "排队中"}
            </span>
            <span style={styles.spacer} />
            <span style={styles.pill}>
              {typeof job?.progress === "number" ? `${Math.round(job.progress * 100)}%` : "准备中"}
            </span>
          </div>
          <div style={styles.progress}>
            <div
              style={{
                ...styles.progressBar,
                transform: `scaleX(${
                  typeof job?.progress === "number" ? Math.max(0.05, job.progress) : 0.05
                })`,
              }}
            />
          </div>
          <div style={styles.stages}>
            {STAGE_ORDER.map((stage, index) => (
              <span
                key={stage}
                style={
                  index < currentStage
                    ? styles.stageDone
                    : index === currentStage
                      ? styles.stageCurrent
                      : undefined
                }
              >
                {STAGE_LABELS[stage]}
              </span>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div style={styles.block}>
          <p style={styles.errorText}>{error}</p>
          <button
            type="button"
            style={styles.secondary}
            onClick={() => {
              if (track) {
                void runAnalysis();
              } else {
                onReadSubtitles();
              }
            }}
            disabled={busy || analyzing}
          >
            {track ? "重试解析" : "重新读取字幕"}
          </button>
        </div>
      )}

      {learning && (
        <>
          <div style={styles.tabs}>
            {(
              [
                ["cards", "要点"],
                ["chapters", "时间轴"],
                ["quick", "速览"],
                ["qa", "问答"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                style={{ ...styles.tab, ...(tab === id ? styles.tabActive : {}) }}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "quick" && (
            <div style={styles.block}>
              {learning.quick_summary ? (
                <>
                  {learning.detailed_summary.overview && (
                    <p style={styles.overview}>
                      {learning.detailed_summary.overview}
                    </p>
                  )}
                  <p style={styles.headline}>{learning.quick_summary.headline}</p>
                  <div style={styles.summaryCard}>
                    <p style={styles.summaryTitle}>核心观点速览</p>
                    <ul style={styles.bullets}>
                      {learning.quick_summary.bullets.map((bullet) => (
                        <li key={bullet} style={styles.bullet}>
                          <span style={styles.bulletDot} />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div style={styles.chips}>
                    {learning.quick_summary.key_terms.map((term) => (
                      <span key={term} style={styles.chip}>
                        {term}
                      </span>
                    ))}
                  </div>
                  {learning.detailed_summary.chapters.length > 0 && (
                    <div style={styles.block}>
                      <div style={styles.blockHead}>
                        <span style={styles.blockTitle}>按时间跳转</span>
                        <span style={styles.spacer} />
                        <span style={styles.pill}>
                          {learning.detailed_summary.chapters.length} 节
                        </span>
                      </div>
                      {learning.detailed_summary.chapters.slice(0, 4).map((chapter) => (
                        <button
                          key={chapter.index}
                          type="button"
                          style={{ ...styles.row, textAlign: "left" }}
                          onClick={() => onSeek(chapter.start_seconds)}
                        >
                          <span style={styles.rowHead}>
                            <span style={styles.time}>
                              {formatClock(chapter.start_seconds)}
                            </span>
                            <span style={styles.rowTitle}>{chapter.title}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p style={styles.note}>这次解析没有生成速览。</p>
              )}
            </div>
          )}

          {tab === "chapters" && (
            <div style={styles.block}>
              {learning.detailed_summary.chapters.length === 0 ? (
                <p style={styles.note}>这次解析没有生成章节。</p>
              ) : (
                <>
                  <p style={styles.note}>点任意时间，播放器会跳到对应位置。</p>
                  {learning.detailed_summary.chapters.map((chapter) => (
                    <button
                      key={chapter.index}
                      type="button"
                      style={{ ...styles.row, textAlign: "left" }}
                      onClick={() => onSeek(chapter.start_seconds)}
                    >
                      <span style={styles.rowHead}>
                        <span style={styles.time}>
                          {formatClock(chapter.start_seconds)}
                        </span>
                        <span style={styles.rowTitle}>{chapter.title}</span>
                      </span>
                      <span style={styles.rowText}>{chapter.summary}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}

          {tab === "cards" && (
            <div style={styles.block}>
              {learning.cards.length === 0 ? (
                <div style={styles.block}>
                  <p style={styles.note}>这次解析没有生成要点，可以看速览或重新读取。</p>
                  <button type="button" style={styles.secondary} onClick={onReadSubtitles}>
                    重新读取并整理
                  </button>
                </div>
              ) : (
                <>
                  <p style={styles.note}>
                    点下面任意一条引用或时间，播放器会跳回视频那一刻核对原话。
                  </p>
                  {learning.cards.map((card) => {
                    const body = card.user_explanation ?? card.explanation;
                    const expanded = expandedCards.has(card.id);
                    const long = body.length > 120;
                    return (
                      <div key={card.id} style={styles.row}>
                        <span style={styles.rowTitle}>{card.user_title ?? card.title}</span>
                        <span style={long && !expanded ? styles.rowTextClamp : styles.rowText}>
                          {body}
                        </span>
                        {long && (
                          <button
                            type="button"
                            style={styles.inlineLink}
                            onClick={() =>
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
                          >
                            {expanded ? "收起" : "展开全文"}
                          </button>
                        )}
                        {card.evidence.slice(0, 2).map((segment) => (
                          <button
                            key={segment.segment_id}
                            type="button"
                            style={styles.quote}
                            onClick={() => onSeek(segment.start_seconds)}
                          >
                            <span style={styles.quoteText}>{segment.text}</span>
                            <span style={styles.quoteMeta}>
                              {formatClock(segment.start_seconds)} · 点这里跳回视频
                            </span>
                          </button>
                        ))}
                        {card.evidence.length > 2 && (
                          <span style={styles.note}>
                            另有 {card.evidence.length - 2} 段字幕证据
                          </span>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}

          {tab === "qa" && <PanelQa videoId={videoId} onSeek={onSeek} />}

          <p style={styles.disclaimer}>内容由 AI 生成，请以引用字幕为准。</p>

          {tab !== "qa" && videoId && (
            <button
              type="button"
              style={styles.qaCta}
              onClick={() => setTab("qa")}
            >
              继续问这个视频
            </button>
          )}

          {videoId && <SaveToKnowledgeBase key={videoId} videoId={videoId} />}

          <button
            type="button"
            style={styles.quiet}
            onClick={onReadSubtitles}
          >
            重新读取并整理
          </button>
        </>
      )}
    </div>
  );
}
