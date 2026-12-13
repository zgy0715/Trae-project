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
import { AnalysisCards } from "./AnalysisCards";
import { PanelQa } from "./PanelQa";
import { useStaleLearningWarning } from "./useStaleLearningWarning";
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
  LLM_AUTH_FAILED: "模型鉴权失败，请检查服务端密钥。",
  LLM_INSUFFICIENT_BALANCE: "模型账户余额不足，请充值或更换密钥。",
  LLM_RATE_LIMITED: "模型服务限流，请稍后再试。",
  LLM_REQUEST_REJECTED: "模型拒绝了这次请求，请检查内容后重试。",
  LLM_TIMEOUT: "模型响应超时，可以再试一次。",
  LLM_HTTP_ERROR: "模型服务暂时不可用。",
  LLM_UNREACHABLE: "无法连接模型服务，请检查网络或代理。",
  LLM_UNAVAILABLE: "模型服务暂时不可用，请稍后重试。",
  LLM_RESPONSE_INVALID: "模型响应格式异常，可以重试。",
  JSON_INVALID: "模型输出格式异常。",
  LLM_OUTPUT_TRUNCATED: "模型输出被长度上限截断，结果不完整。",
  EVIDENCE_INVALID: "生成的章节或卡片证据不足，本次结果没有发布。",
  TRANSCRIPT_TOO_LONG: "字幕超过 5 万字，请换较短的视频。",
  TRANSCRIPT_TOO_LARGE: "字幕文件过大，请换较短的视频。",
  SUBTITLE_NOT_FOUND: "这个视频还没有可用字幕。",
  SUBTITLE_INVALID: "字幕内容不可用，请重新读取或上传 SRT / VTT。",
  VIDEO_CONTEXT_MISMATCH: "页面视频与任务不一致，请重新读取。",
  VIDEO_BUSY: "这个视频还有任务在进行中，请稍后再试。",
  TOKEN_REVOKED: "扩展配对已失效，请到 Web 设置重新配对。",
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
  const [overviewExpanded, setOverviewExpanded] = useState(false);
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

  const staleWarning = useStaleLearningWarning(learning);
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
        lastError?: { code: string; message: string } | null;
      };
      if (!state.videoId) {
        return;
      }
      setVideoId(state.videoId);
      if (state.activeJobId) {
        void pollJob(state.activeJobId, state.videoId);
        return;
      }
      if (state.analysisStatus === "failed") {
        setError(
          `上次解析失败：${state.lastError?.message ?? "原因未记录"}。可以重新读取字幕后再试。`,
        );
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

  if (!track && !learning && !job && !busy && !error) {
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
          {job && (job.status === "queued" || job.status === "processing") && videoId ? (
            <button
              type="button"
              style={styles.secondary}
              onClick={() => {
                setError(null);
                void pollJob(job.id, videoId);
              }}
            >
              继续等待这个任务
            </button>
          ) : (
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
          )}
        </div>
      )}

      {staleWarning && (
        <div style={styles.warnBox} role="alert">
          <p style={styles.warnText}>{staleWarning}</p>
          <button type="button" style={styles.secondary} onClick={onReadSubtitles}>
            重新读取并整理
          </button>
        </div>
      )}

      {learning && (
        <>
          <div style={styles.resultTabs}>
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
                style={{ ...styles.resultTab, ...(tab === id ? styles.resultTabActive : {}) }}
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
                    <div style={styles.block}>
                      <p
                        style={
                          overviewExpanded || learning.detailed_summary.overview.length <= 160
                            ? styles.overview
                            : styles.overviewClamp
                        }
                      >
                        {learning.detailed_summary.overview}
                      </p>
                      {learning.detailed_summary.overview.length > 160 && (
                        <button
                          type="button"
                          style={styles.inlineLink}
                          onClick={() => setOverviewExpanded((value) => !value)}
                        >
                          {overviewExpanded ? "收起" : "展开全文"}
                        </button>
                      )}
                    </div>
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
            <AnalysisCards
              cards={learning.cards}
              onSeek={onSeek}
              onReadSubtitles={onReadSubtitles}
            />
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
