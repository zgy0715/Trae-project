import { useCallback, useEffect, useRef, useState } from "react";

import type {
  JobInfo,
  JobStage,
  KnowledgeBaseSummary,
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
}: AnalysisPanelProps) {
  const [videoId, setVideoId] = useState<string | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [learning, setLearning] = useState<LearningResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"quick" | "chapters" | "cards" | "qa">("quick");
  const [kbs, setKbs] = useState<KnowledgeBaseSummary[] | null>(null);
  const [kbId, setKbId] = useState("");
  const [kbBusy, setKbBusy] = useState(false);
  const [kbError, setKbError] = useState<string | null>(null);
  const [kbNotice, setKbNotice] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 有结果后才需要“存到知识库”，此时再读库列表，避免面板一打开就多打一次请求。
  useEffect(() => {
    if (!connected || !learning) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = (await browser.runtime.sendMessage({
          type: "GET_KNOWLEDGE_BASES",
          requestId: crypto.randomUUID(),
        })) as ExtensionResponse;
        if (cancelled || !mountedRef.current) {
          return;
        }
        if (!response.ok) {
          setKbs([]);
          setKbError(
            `${response.error?.code ?? "KB_LIST_FAILED"}：${
              response.error?.message ?? "读取知识库失败"
            }`,
          );
          return;
        }
        const list = response.data as KnowledgeBaseSummary[];
        setKbs(list);
        setKbId((current) =>
          current && list.some((kb) => kb.id === current) ? current : list[0]?.id ?? "",
        );
      } catch {
        if (!cancelled && mountedRef.current) {
          setKbs([]);
          setKbError("读取知识库失败，请稍后重试。");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connected, learning]);

  const track = draftState.status === "ready" ? draftState.track : null;
  const unusable = track?.quality.status === "unusable";

  const addToKnowledgeBase = async () => {
    if (!videoId || !kbId) {
      return;
    }
    setKbBusy(true);
    setKbError(null);
    setKbNotice(null);
    try {
      const response = (await browser.runtime.sendMessage({
        type: "ADD_TO_KB",
        requestId: crypto.randomUUID(),
        kbId,
        videoId,
      })) as ExtensionResponse;
      if (!response.ok) {
        setKbError(
          `${response.error?.code ?? "KB_ADD_FAILED"}：${
            response.error?.message ?? "加入知识库失败"
          }`,
        );
        return;
      }
      const data = response.data as { already_member: boolean; video_count: number };
      const name = kbs?.find((kb) => kb.id === kbId)?.name ?? "知识库";
      setKbNotice(
        data.already_member
          ? `这个视频原本就在「${name}」里。`
          : `已加入「${name}」，库里共 ${data.video_count} 个视频。`,
      );
    } catch (error) {
      setKbError(error instanceof Error ? error.message : "加入知识库失败");
    } finally {
      if (mountedRef.current) {
        setKbBusy(false);
      }
    }
  };

  const runAnalysis = useCallback(async () => {
    const context = session.currentContext;
    if (!context || draftState.status !== "ready") {
      return;
    }
    if (
      draftState.identity.generation !== session.generation ||
      draftState.identity.pageVideoKey !== context.pageVideoKey
    ) {
      setError("页面已经切换，这份字幕属于旧页面，请重新读取。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let targetVideoId = videoId;
      if (!targetVideoId) {
        const upload = (await browser.runtime.sendMessage({
          type: "UPLOAD_SUBTITLE",
          requestId: crypto.randomUUID(),
          context: contextToPayload(context),
          track: trackToPayload(draftState.track, draftState.fileName),
        })) as ExtensionResponse;
        if (!upload.ok) {
          setError(`${upload.error?.code ?? "UPLOAD_FAILED"}：${upload.error?.message ?? "上传失败"}`);
          return;
        }
        targetVideoId = (upload.data as { videoId: string }).videoId;
        if (!mountedRef.current) {
          return;
        }
        setVideoId(targetVideoId);
      }

      const started = (await browser.runtime.sendMessage({
        type: "START_ANALYSIS",
        requestId: crypto.randomUUID(),
        videoId: targetVideoId,
        idempotencyKey: newIdempotencyKey(),
      })) as ExtensionResponse;
      if (!started.ok) {
        setError(
          `${started.error?.code ?? "ANALYSIS_FAILED"}：${started.error?.message ?? "无法开始解析"}`,
        );
        return;
      }
      const jobId = (started.data as { jobId: string }).jobId;
      await pollJob(jobId, targetVideoId);
    } catch (caught) {
      if (mountedRef.current) {
        setError(caught instanceof Error ? caught.message : "解析失败");
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [draftState, session, videoId]);

  const autoStartHandled = useRef(0);
  useEffect(() => {
    if (!autoStartSignal || autoStartSignal === autoStartHandled.current) {
      return;
    }
    if (draftState.status !== "ready" || !connected) {
      return;
    }
    autoStartHandled.current = autoStartSignal;
    void runAnalysis();
  }, [autoStartSignal, connected, draftState, runAnalysis]);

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
        setError(`${response.error?.code ?? "JOB_FAILED"}：${response.error?.message ?? "读取进度失败"}`);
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
        if (mountedRef.current && result.ok) {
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
    if (!connected) {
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

  if (!track && !learning) {
    return (
      <div style={styles.body}>
        <p style={styles.note}>
          这个视频还没有字幕。选一份你自己有权限使用的 SRT / VTT 字幕，就能在这里直接解析。
        </p>
        <button type="button" style={styles.secondary} onClick={onGoSubtitle}>
          选择字幕文件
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
            onClick={() => void runAnalysis()}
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

      {error && <p style={styles.errorText}>{error}</p>}

      {learning && (
        <>
          <div style={styles.tabs}>
            {(
              [
                ["quick", "速览"],
                ["chapters", "时间轴"],
                ["cards", "卡片"],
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
                  <p style={styles.headline}>{learning.quick_summary.headline}</p>
                  <ul style={styles.bullets}>
                    {learning.quick_summary.bullets.map((bullet) => (
                      <li key={bullet} style={styles.bullet}>
                        <span style={styles.bulletDot} />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                  <div style={styles.chips}>
                    {learning.quick_summary.key_terms.map((term) => (
                      <span key={term} style={styles.chip}>
                        {term}
                      </span>
                    ))}
                  </div>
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
                learning.detailed_summary.chapters.map((chapter) => (
                  <button
                    key={chapter.index}
                    type="button"
                    style={{ ...styles.row, textAlign: "left" }}
                    onClick={() => onSeek(chapter.start_seconds)}
                  >
                    <span style={styles.rowHead}>
                      <span style={styles.time}>{formatClock(chapter.start_seconds)}</span>
                      <span style={styles.rowTitle}>{chapter.title}</span>
                    </span>
                    <span style={styles.rowText}>{chapter.summary}</span>
                  </button>
                ))
              )}
            </div>
          )}

          {tab === "cards" && (
            <div style={styles.block}>
              {learning.cards.length === 0 ? (
                <p style={styles.note}>这次解析没有生成卡片。</p>
              ) : (
                learning.cards.map((card) => (
                  <div key={card.id} style={styles.row}>
                    <span style={styles.rowTitle}>{card.user_title ?? card.title}</span>
                    <span style={styles.rowText}>
                      {card.user_explanation ?? card.explanation}
                    </span>
                    {card.evidence.slice(0, 2).map((segment) => (
                      <button
                        key={segment.segment_id}
                        type="button"
                        style={styles.quote}
                        onClick={() => onSeek(segment.start_seconds)}
                      >
                        <span>{segment.text}</span>
                        <span style={styles.quoteMeta}>
                          {formatClock(segment.start_seconds)} · 点这里跳回视频
                        </span>
                      </button>
                    ))}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === "qa" && <PanelQa videoId={videoId} onSeek={onSeek} />}

          <div style={styles.box}>
            <div style={styles.blockHead}>
              <span style={styles.blockTitle}>存到知识库</span>
              <span style={styles.spacer} />
              {kbs !== null && <span style={styles.pill}>{kbs.length} 个</span>}
            </div>
            {kbs === null && <p style={styles.note}>正在读取知识库…</p>}
            {kbs !== null && kbs.length === 0 && (
              <p style={styles.note}>还没有知识库，先去 Web「知识库」新建一个。</p>
            )}
            {kbs !== null && kbs.length > 0 && (
              <>
                <select
                  value={kbId}
                  onChange={(event) => setKbId(event.currentTarget.value)}
                  style={styles.input}
                  aria-label="选择要加入的知识库"
                >
                  {kbs.map((kb) => (
                    <option key={kb.id} value={kb.id}>
                      {kb.name}（{kb.video_count} 个视频）
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  style={{ ...styles.secondary, opacity: kbBusy ? 0.6 : 1 }}
                  onClick={() => void addToKnowledgeBase()}
                  disabled={kbBusy || !kbId}
                >
                  {kbBusy ? "正在加入…" : "加入这个知识库"}
                </button>
              </>
            )}
            {kbError && <p style={styles.errorText}>{kbError}</p>}
            {kbNotice && <p style={styles.okText}>{kbNotice}</p>}
          </div>

          <button
            type="button"
            style={styles.quiet}
            onClick={() => {
              setLearning(null);
              setJob(null);
              setError(null);
            }}
          >
            重新解析
          </button>
        </>
      )}
    </div>
  );
}
