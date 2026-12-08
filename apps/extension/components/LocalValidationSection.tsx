import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from "react";

import type { VideoContext } from "@knowflow/contracts";

import type { VideoContextSession } from "../lib/video-context-session";
import {
  contextToPayload,
  trackToPayload,
  type ExtensionResponse,
  type PublicAuth,
} from "../lib/extension-auth";
import {
  LocalSeekController,
  type LocalSeekResult,
  type SeekablePlayer,
} from "../lib/player-seek";
import {
  parseSubtitleFile,
  SubtitleDraftController,
  type DraftIdentity,
  type SubtitleDraftState,
  type SubtitleQualityStatus,
  type SubtitleSegment,
  type SubtitleSourceType,
} from "../lib/subtitles";

interface LocalValidationSectionProps {
  session: VideoContextSession;
  context: VideoContext | null;
  version: string;
  backgroundStatus: string;
  generation: number;
}

const QUALITY_LABELS: Record<SubtitleQualityStatus, string> = {
  usable: "可用",
  warning: "有警告",
  unusable: "不可用",
};

const REASON_LABELS: Record<NonNullable<LocalSeekResult["reason"]>, string> = {
  PLAYER_NOT_FOUND: "未找到播放器",
  PLAYER_NOT_READY: "播放器元数据未就绪",
  INVALID_TARGET: "目标秒数非法",
  TARGET_OUT_OF_RANGE: "目标超出视频时长",
  PLAYER_REPLACED: "播放器已被替换",
  TIMEOUT: "跳转超时",
  VIDEO_CONTEXT_MISMATCH: "当前页面与目标视频不一致",
  STALE_REQUEST: "旧请求已失效",
  SEEK_FAILED: "播放器跳转失败",
  TOLERANCE_EXCEEDED: "已执行但误差超过 1.5 秒",
};

function sourceLabel(sourceType: SubtitleSourceType): string {
  return sourceType === "uploaded_srt" ? "SRT" : "VTT";
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  const totalMilliseconds = Math.round(seconds * 1000);
  const milliseconds = totalMilliseconds % 1000;
  const totalSeconds = Math.floor(totalMilliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainderSeconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(remainderSeconds).padStart(2, "0");
  const mmm = String(milliseconds).padStart(3, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}.${mmm}` : `${mm}:${ss}.${mmm}`;
}

function formatClockShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainderSeconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(remainderSeconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "未知大小";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function seekOutcomeLabel(result: LocalSeekResult): string {
  if (!result.requestCurrent) {
    return "被取代";
  }
  if (result.success) {
    return result.buffering ? "成功（已定位，缓冲中）" : "成功";
  }
  return "失败";
}

function historyOutcomeLabel(result: LocalSeekResult): string {
  if (!result.requestCurrent) {
    return "被取代";
  }
  if (result.success) {
    return result.buffering ? "成功·缓冲" : "成功";
  }
  return "失败";
}

function historyPositionLabel(result: LocalSeekResult): string {
  if (!result.requestCurrent) {
    return "—/—";
  }
  return `${result.positionReached ? "是" : "否"}/${result.mediaReady ? "是" : "否"}`;
}

function captureIdentity(session: VideoContextSession): DraftIdentity | null {
  const context = session.currentContext;
  if (!context) {
    return null;
  }
  return { generation: session.generation, pageVideoKey: context.pageVideoKey };
}

export function LocalValidationSection({
  session,
  context,
  version,
  backgroundStatus,
  generation,
}: LocalValidationSectionProps) {
  const draftControllerRef = useRef<SubtitleDraftController | null>(null);
  const seekControllerRef = useRef<LocalSeekController | null>(null);

  if (draftControllerRef.current === null) {
    draftControllerRef.current = new SubtitleDraftController(
      parseSubtitleFile,
      () => captureIdentity(session),
    );
  }
  if (seekControllerRef.current === null) {
    seekControllerRef.current = new LocalSeekController({
      resolvePlayer: () =>
        document.querySelector<HTMLVideoElement>("video") as SeekablePlayer | null,
      getIdentity: () => captureIdentity(session),
    });
  }

  const draftController = draftControllerRef.current;
  const seekController = seekControllerRef.current;

  const [draftState, setDraftState] = useState<SubtitleDraftState>(() =>
    draftController.getState(),
  );
  const [seekResult, setSeekResult] = useState<LocalSeekResult | null>(null);
  const [seekPending, setSeekPending] = useState(false);
  const [seekHistory, setSeekHistory] = useState<LocalSeekResult[]>([]);
  const [manualTarget, setManualTarget] = useState("");
  const [visibleCount, setVisibleCount] = useState(100);
  const [issuesExpanded, setIssuesExpanded] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    size: number;
  } | null>(null);
  const [authInfo, setAuthInfo] = useState<PublicAuth | { connected: false } | null>(null);
  const [apiBaseUrl, setApiBaseUrl] = useState("http://127.0.0.1:8000/api/v1");
  const [pairingCode, setPairingCode] = useState("");
  const [serverBusy, setServerBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<{
    videoId: string;
    trackId: string;
    segmentCount: number;
    videoIsNew: boolean;
    trackIsNew: boolean;
  } | null>(null);
  const mountedRef = useRef(true);
  const seekEpochRef = useRef(0);

  useEffect(() => {
    const unsubscribe = draftController.subscribe(setDraftState);
    return unsubscribe;
  }, [draftController]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      draftController.invalidate();
      seekController.invalidate();
    };
  }, [draftController, seekController]);

  const track = draftState.status === "ready" ? draftState.track : null;
  const trackIdentity = draftState.status === "ready" ? draftState.identity : null;

  useEffect(() => {
    setVisibleCount(100);
    setIssuesExpanded(false);
  }, [track?.trackHash]);

  const hasIdentity = Boolean(session.currentContext);

  const refreshAuthStatus = async () => {
    try {
      const response = (await browser.runtime.sendMessage({
        type: "GET_AUTH_STATUS",
        requestId: crypto.randomUUID(),
      })) as ExtensionResponse;
      if (response?.ok) {
        setAuthInfo(response.data as PublicAuth | { connected: false });
      } else {
        setAuthInfo({ connected: false });
      }
    } catch {
      setAuthInfo({ connected: false });
    }
  };

  useEffect(() => {
    void refreshAuthStatus();
  }, []);

  const handlePair = async () => {
    if (!pairingCode.trim()) {
      return;
    }
    setServerBusy(true);
    setServerError(null);
    try {
      const response = (await browser.runtime.sendMessage({
        type: "PAIR_EXTENSION",
        requestId: crypto.randomUUID(),
        apiBaseUrl,
        code: pairingCode.trim(),
        clientName: "KnowFlow Chrome",
        extensionVersion: browser.runtime.getManifest().version,
      })) as ExtensionResponse;
      if (!mountedRef.current) {
        return;
      }
      if (!response.ok) {
        setServerError(
          `${response.error?.code ?? "PAIR_FAILED"}：${response.error?.message ?? "配对失败"}`,
        );
        return;
      }
      setAuthInfo(response.data as PublicAuth);
      setPairingCode("");
    } catch (error) {
      if (mountedRef.current) {
        setServerError(error instanceof Error ? error.message : "配对失败");
      }
    } finally {
      if (mountedRef.current) {
        setServerBusy(false);
      }
    }
  };

  const handleDisconnect = async () => {
    setServerBusy(true);
    setServerError(null);
    try {
      await browser.runtime.sendMessage({
        type: "DISCONNECT_EXTENSION",
        requestId: crypto.randomUUID(),
      });
      if (mountedRef.current) {
        setAuthInfo({ connected: false });
        setUploadResult(null);
      }
    } catch (error) {
      if (mountedRef.current) {
        setServerError(error instanceof Error ? error.message : "断开失败");
      }
    } finally {
      if (mountedRef.current) {
        setServerBusy(false);
      }
    }
  };

  const handleUpload = async () => {
    if (
      draftState.status !== "ready" ||
      !trackIdentity ||
      !session.currentContext
    ) {
      return;
    }
    const readyTrack = draftState.track;
    const identity = captureIdentity(session);
    if (
      !identity ||
      identity.generation !== trackIdentity.generation ||
      identity.pageVideoKey !== trackIdentity.pageVideoKey
    ) {
      setServerError("页面身份已变化，拒绝上传旧字幕。");
      return;
    }
    setServerBusy(true);
    setServerError(null);
    setUploadResult(null);
    try {
      const response = (await browser.runtime.sendMessage({
        type: "UPLOAD_SUBTITLE",
        requestId: crypto.randomUUID(),
        context: contextToPayload(session.currentContext),
        track: trackToPayload(readyTrack, draftState.fileName),
      })) as ExtensionResponse;
      if (!mountedRef.current) {
        return;
      }
      const current = captureIdentity(session);
      if (
        !current ||
        current.generation !== trackIdentity.generation ||
        current.pageVideoKey !== trackIdentity.pageVideoKey
      ) {
        return;
      }
      if (!response.ok) {
        if (response.error?.code === "TOKEN_REVOKED") {
          setAuthInfo({ connected: false });
        }
        setServerError(
          `${response.error?.code ?? "UPLOAD_FAILED"}：${response.error?.message ?? "上传失败"}`,
        );
        return;
      }
      setUploadResult(response.data as {
        videoId: string;
        trackId: string;
        segmentCount: number;
        videoIsNew: boolean;
        trackIsNew: boolean;
      });
    } catch (error) {
      if (mountedRef.current) {
        setServerError(error instanceof Error ? error.message : "上传失败");
      }
    } finally {
      if (mountedRef.current) {
        setServerBusy(false);
      }
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) {
      return;
    }
    seekEpochRef.current += 1;
    setSelectedFile({ name: file.name, size: file.size });
    seekController.invalidate();
    setSeekResult(null);
    setSeekPending(false);
    setSeekHistory([]);
    void draftController.selectFile(file, captureIdentity(session));
  };

  const requestSeek = async (
    targetSeconds: number,
    expectedIdentity?: DraftIdentity,
  ) => {
    const epoch = seekEpochRef.current;
    setSeekPending(true);
    setSeekResult(null);
    const result = await seekController.seek(targetSeconds, expectedIdentity);
    if (!mountedRef.current || epoch !== seekEpochRef.current) {
      return;
    }

    const isLatest = seekController.isLatestRequest(result.requestId);
    if (!isLatest || !result.requestCurrent) {
      // D-03：stale 请求仍写入记录表，但绝不覆盖当前结果区。
      const staleResult: LocalSeekResult =
        result.requestCurrent && !isLatest
          ? {
              ...result,
              requestCurrent: false,
              success: false,
              reason: "STALE_REQUEST",
            }
          : result;
      setSeekHistory((history) => [staleResult, ...history].slice(0, 30));
      return;
    }

    setSeekPending(false);
    setSeekResult(result);
    setSeekHistory((history) => [result, ...history].slice(0, 30));
  };

  const handleManualSeek = () => {
    if (!hasIdentity) {
      return;
    }
    const trimmed = manualTarget.trim();
    void requestSeek(trimmed === "" ? Number.NaN : Number(trimmed));
  };

  const quality = track?.quality ?? null;
  const segmentCount = track?.segments.length ?? 0;
  const connected = Boolean(authInfo && "connected" in authInfo && authInfo.connected);
  const pairingKnown = authInfo !== null;
  const fileLabel = track ? "换一个字幕文件" : "选择 SRT / VTT 文件";

  return (
    <div style={styles.body}>
      {/* ---------- 字幕 ---------- */}
      <section style={styles.block}>
        <div style={styles.blockHead}>
          <h2 style={styles.blockTitle}>字幕</h2>
          {quality ? (
            <span style={quality.status === "usable" ? styles.pillOk : styles.pillWarn}>
              {QUALITY_LABELS[quality.status]}
            </span>
          ) : (
            <span style={styles.pillMuted}>未选择</span>
          )}
        </div>

        {track ? (
          <p style={styles.fileLine}>
            {selectedFile
              ? selectedFile.name
              : draftState.status === "ready"
                ? draftState.fileName
                : ""}
            <span style={styles.fileMeta}>
              {sourceLabel(track.sourceType)} · {segmentCount} 段
              {selectedFile ? ` · ${formatFileSize(selectedFile.size)}` : ""}
            </span>
          </p>
        ) : (
          <p style={styles.note}>这份视频还没有字幕。选一个你自己有权限使用的字幕文件。</p>
        )}

        <label style={track ? styles.linkLabel : styles.fileLabel}>
          <input
            type="file"
            accept=".srt,.vtt"
            onChange={handleFileChange}
            disabled={!hasIdentity}
            style={styles.hiddenInput}
            aria-label="选择本地 SRT 或 VTT 字幕"
          />
          <span style={track ? styles.linkText : styles.fileButton}>{fileLabel}</span>
        </label>

        {!hasIdentity && (
          <p style={styles.errorText}>当前页面还没识别出视频，不能加载字幕。</p>
        )}
        {draftState.status === "parsing" && (
          <p style={styles.pending}>正在解析 {draftState.fileName}…</p>
        )}
        {draftState.status === "error" && (
          <div style={styles.errorBox}>
            <span>{draftState.error.message}</span>
            <span style={styles.errorCode}>{draftState.error.code}</span>
          </div>
        )}
        {quality?.status === "unusable" && (
          <p style={styles.errorText}>这份字幕质量不可用，不能作为证据保存。</p>
        )}
        {quality?.status === "warning" && (
          <p style={styles.warnText}>有少量问题，可以继续保存；明细在诊断里。</p>
        )}
        {!track && hasIdentity && draftState.status !== "parsing" && (
          <p style={styles.note}>只读本地文件，不会自动上传，也不会提交 AI 分析。</p>
        )}
      </section>

      {/* ---------- 片段 ---------- */}
      {track && quality && quality.status !== "unusable" && (
        <details style={styles.disclosure}>
          <summary style={styles.summary}>
            <span style={styles.summaryTitle}>字幕片段</span>
            <span style={styles.summaryMeta}>{segmentCount} 段 · 点时间跳回视频</span>
          </summary>
          <div style={styles.disclosureBody}>
            <SegmentList
              segments={track.segments}
              visibleCount={visibleCount}
              onShowMore={() => setVisibleCount((count) => count + 100)}
              onSeek={(segment) => void requestSeek(segment.startSeconds, trackIdentity ?? undefined)}
            />
          </div>
        </details>
      )}

      {/* ---------- 保存 ---------- */}
      <section style={styles.block}>
        <div style={styles.blockHead}>
          <h2 style={styles.blockTitle}>保存到视频库</h2>
          {pairingKnown && (
            <span style={connected ? styles.pillOk : styles.pillMuted}>
              {connected ? "已配对" : "未配对"}
            </span>
          )}
        </div>

        {!pairingKnown && <p style={styles.note}>正在检查配对状态…</p>}

        {pairingKnown && !connected && (
          <>
            <p style={styles.note}>
              在 Web 的「设置 → 扩展配对」生成一次性配对码，填在这里，以后不用再填。
            </p>
            <div style={styles.inlineRow}>
              <input
                value={pairingCode}
                onChange={(event) => setPairingCode(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    void handlePair();
                  }
                }}
                placeholder="8 位配对码"
                style={styles.inlineInput}
                spellCheck={false}
              />
              <button
                type="button"
                style={styles.primarySmall}
                onClick={() => void handlePair()}
                disabled={serverBusy || !pairingCode.trim()}
              >
                {serverBusy ? "配对中" : "配对"}
              </button>
            </div>
          </>
        )}

        {pairingKnown && connected && track && quality?.status !== "unusable" && (
          <button
            type="button"
            style={styles.primary}
            onClick={() => void handleUpload()}
            disabled={serverBusy}
          >
            {serverBusy ? "正在保存…" : "保存字幕到视频库"}
          </button>
        )}

        {pairingKnown && connected && !track && (
          <p style={styles.note}>选好字幕后就能保存。</p>
        )}

        {uploadResult && (
          <div style={styles.successBox}>
            已保存 · {uploadResult.segmentCount} 段字幕
            {uploadResult.videoIsNew ? "，视频已建档" : ""}。去 Web 的视频库查看学习结果。
          </div>
        )}

        {serverError && <p style={styles.errorText}>{serverError}</p>}
      </section>

      {/* ---------- 诊断 ---------- */}
      <details style={styles.diag}>
        <summary style={styles.diagSummary}>诊断</summary>
        <div style={styles.diagBody}>
          <dl style={styles.diagList}>
            <DiagRow label="BV 号" value={context?.platformVideoId ?? "—"} mono />
            <DiagRow
              label="分 P"
              value={context ? `P${context.partNumber ?? context.partKey}` : "—"}
            />
            <DiagRow label="CID" value={context?.cid ? String(context.cid) : "未获取"} mono />
            <DiagRow label="video_key" value={context?.pageVideoKey ?? "—"} mono />
            <DiagRow label="播放器" value={context?.playerState ?? "—"} />
            <DiagRow label="页面代次" value={String(generation)} mono />
            <DiagRow label="扩展版本" value={`v${version}`} />
            <DiagRow label="Background" value={backgroundStatus} />
          </dl>

          <label style={styles.diagField}>
            <span style={styles.diagKey}>API 地址</span>
            <input
              value={apiBaseUrl}
              onChange={(event) => setApiBaseUrl(event.currentTarget.value)}
              style={styles.diagInput}
              spellCheck={false}
            />
          </label>

          {connected && (
            <button
              type="button"
              style={styles.linkButton}
              onClick={() => void handleDisconnect()}
              disabled={serverBusy}
            >
              断开配对
            </button>
          )}

          {quality && (
            <>
              <div style={styles.statGrid}>
                <Stat label="有效片段" value={String(segmentCount)} />
                <Stat label="总块数" value={String(quality.totalBlocks)} />
                <Stat label="隔离" value={String(quality.isolatedInvalidCount)} />
                <Stat label="问题" value={String(quality.issues.length)} />
                <Stat
                  label="信息比"
                  value={`${(quality.informativeCueRatio * 100).toFixed(1)}%`}
                />
                <Stat label="trackHash" value={track ? track.trackHash.slice(0, 12) : "—"} mono />
              </div>

              {quality.issues.length > 0 && (
                <div style={styles.issueList}>
                  {(issuesExpanded ? quality.issues : quality.issues.slice(0, 5)).map(
                    (issue, index) => (
                      <div key={`${issue.code}-${issue.sourceBlockIndex}-${index}`} style={styles.issueRow}>
                        <span style={styles.issueCode}>{issue.code}</span>
                        <span>
                          {issue.message}（块 {issue.sourceBlockIndex + 1}）
                        </span>
                      </div>
                    ),
                  )}
                  {quality.issues.length > 5 && (
                    <button
                      type="button"
                      style={styles.linkButton}
                      onClick={() => setIssuesExpanded((expanded) => !expanded)}
                    >
                      {issuesExpanded ? "收起问题" : `展开全部 ${quality.issues.length} 条`}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          <div style={styles.seekBox}>
            <div style={styles.seekTitle}>跳转测试（TV-04）</div>
            <div style={styles.inlineRow}>
              <input
                type="number"
                min={0}
                step={0.001}
                value={manualTarget}
                onChange={(event) => setManualTarget(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    handleManualSeek();
                  }
                }}
                placeholder="目标秒数，如 12.5"
                style={styles.inlineInput}
                aria-label="跳转测试目标秒数"
                disabled={!hasIdentity}
              />
              <button
                type="button"
                style={styles.primarySmall}
                onClick={handleManualSeek}
                disabled={!hasIdentity}
              >
                跳转
              </button>
            </div>
            <p style={styles.diagHint}>
              只操作当前 HTML5 播放器，不调用 play()，不改你的暂停状态。容差 1.5 秒。
            </p>

            {seekPending && <p style={styles.pending}>等待播放器完成跳转…</p>}

            {seekResult && (
              <div
                style={{
                  ...styles.resultBox,
                  ...(seekResult.success ? styles.resultOk : styles.resultFail),
                }}
              >
                <div style={styles.resultLine}>
                  目标 {formatClock(seekResult.targetSeconds)} · 实际{" "}
                  {seekResult.actualSeconds === null ? "—" : formatClock(seekResult.actualSeconds)} ·
                  误差{" "}
                  {seekResult.errorSeconds === null
                    ? "—"
                    : `${seekResult.errorSeconds.toFixed(3)}s`}
                </div>
                <div style={styles.resultLine}>
                  定位 {seekResult.positionReached ? "是" : "否"} · 就绪{" "}
                  {seekResult.mediaReady ? "是" : "否"} · 缓冲 {seekResult.buffering ? "是" : "否"} ·
                  达标 {seekResult.withinTolerance ? "是" : "否"}
                </div>
                <div style={styles.resultLine}>
                  结果 <strong>{seekOutcomeLabel(seekResult)}</strong>
                  {seekResult.reason ? ` · ${REASON_LABELS[seekResult.reason]}` : ""}
                </div>
                <div style={styles.monoSmall}>
                  #{seekResult.requestId} · gen {seekResult.generation} · {seekResult.pageVideoKey}
                </div>
              </div>
            )}

            {seekHistory.length > 0 && (
              <div style={styles.historyWrap}>
                <div style={styles.historyTitle}>本次页面跳转记录（最近 30 条）</div>
                <table style={styles.historyTable}>
                  <thead>
                    <tr>
                      <th style={styles.th}>#</th>
                      <th style={styles.th}>目标</th>
                      <th style={styles.th}>实际</th>
                      <th style={styles.th}>误差</th>
                      <th style={styles.th}>定位/就绪</th>
                      <th style={styles.th}>结果</th>
                      <th style={styles.th}>原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {seekHistory.map((result) => (
                      <tr key={result.requestId}>
                        <td style={styles.td}>{result.requestId}</td>
                        <td style={styles.td}>{formatClock(result.targetSeconds)}</td>
                        <td style={styles.td}>
                          {result.actualSeconds === null ? "—" : formatClock(result.actualSeconds)}
                        </td>
                        <td style={styles.td}>
                          {result.errorSeconds === null ? "—" : result.errorSeconds.toFixed(2)}
                        </td>
                        <td style={styles.td}>{historyPositionLabel(result)}</td>
                        <td style={styles.td}>{historyOutcomeLabel(result)}</td>
                        <td style={styles.td}>
                          {result.reason ? REASON_LABELS[result.reason] : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}

function DiagRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={styles.diagRow}>
      <dt style={styles.diagKey}>{label}</dt>
      <dd style={{ ...styles.diagValue, ...(mono ? styles.mono : {}) }}>{value}</dd>
    </div>
  );
}

function Stat({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={styles.stat}>
      <span style={styles.statLabel}>{label}</span>
      <span style={{ ...styles.statValue, ...(mono ? styles.mono : {}) }}>{value}</span>
    </div>
  );
}

function SegmentList({
  segments,
  visibleCount,
  onShowMore,
  onSeek,
}: {
  segments: SubtitleSegment[];
  visibleCount: number;
  onShowMore: () => void;
  onSeek: (segment: SubtitleSegment) => void;
}) {
  const visible = segments.slice(0, visibleCount);
  const remaining = segments.length - visible.length;

  return (
    <div style={styles.segmentBlock}>
      <div style={styles.segmentList}>
        {visible.map((segment) => (
          <div key={segment.segmentId} style={styles.segmentRow}>
            <button
              type="button"
              style={styles.timeButton}
              onClick={() => onSeek(segment)}
              title="跳回这一段"
            >
              {formatClockShort(segment.startSeconds)}
            </button>
            <span style={styles.segmentText}>{segment.normalizedText}</span>
          </div>
        ))}
      </div>
      {remaining > 0 && (
        <button type="button" style={styles.linkButton} onClick={onShowMore}>
          显示更多（还有 {remaining} 段）
        </button>
      )}
    </div>
  );
}

/* ---------- 设计 token，对齐 Web 端 ---------- */

const INK = "#17161a";
const INK_2 = "#46434d";
const MUTED = "#7a7682";
const LINE = "rgba(23, 22, 26, 0.09)";
const ACCENT = "#0f6b58";
const ACCENT_SOFT = "rgba(15, 107, 88, 0.09)";
const CARD = "#ffffff";
const ERROR = "#ac3327";
const ERROR_SOFT = "rgba(172, 51, 39, 0.07)";
const WARN = "#a1600a";

const styles: Record<string, CSSProperties> = {
  body: { marginTop: "4px" },
  block: {
    marginTop: "18px",
    paddingTop: "16px",
    borderTop: `1px solid ${LINE}`,
  },
  blockHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    marginBottom: "10px",
  },
  blockTitle: {
    margin: 0,
    fontFamily:
      '"Segoe UI Variable Display", "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: "16px",
    fontWeight: 600,
    letterSpacing: "-0.02em",
    color: INK,
  },
  pillOk: {
    padding: "2px 9px",
    borderRadius: "999px",
    background: ACCENT_SOFT,
    color: ACCENT,
    fontSize: "14px",
    fontWeight: 500,
    whiteSpace: "nowrap",
  },
  pillWarn: {
    padding: "2px 9px",
    borderRadius: "999px",
    background: "rgba(161, 96, 10, 0.10)",
    color: WARN,
    fontSize: "14px",
    fontWeight: 500,
    whiteSpace: "nowrap",
  },
  pillMuted: {
    padding: "2px 9px",
    borderRadius: "999px",
    background: "rgba(23, 22, 26, 0.05)",
    color: MUTED,
    fontSize: "14px",
    whiteSpace: "nowrap",
  },
  fileLine: {
    margin: "0 0 10px",
    color: INK,
    fontSize: "15px",
    overflowWrap: "anywhere",
  },
  fileMeta: { display: "block", marginTop: "2px", color: MUTED, fontSize: "14px" },
  note: { margin: "6px 0 0", color: MUTED, fontSize: "14px", lineHeight: 1.6 },
  hiddenInput: { display: "none" },
  fileLabel: { display: "inline-flex" },
  fileButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: "38px",
    padding: "0 18px",
    borderRadius: "999px",
    border: "1px solid rgba(23, 22, 26, 0.16)",
    background: CARD,
    color: INK,
    fontSize: "15px",
    cursor: "pointer",
  },
  linkLabel: { display: "inline-flex" },
  linkText: {
    display: "inline-flex",
    color: ACCENT,
    fontSize: "14px",
    fontWeight: 500,
    cursor: "pointer",
  },
  linkButton: {
    alignSelf: "flex-start",
    padding: "4px 0",
    border: "none",
    background: "none",
    color: ACCENT,
    fontSize: "14px",
    fontWeight: 500,
    cursor: "pointer",
  },
  pending: { margin: "8px 0 0", color: WARN, fontSize: "14px" },
  warnText: { margin: "8px 0 0", color: WARN, fontSize: "14px", lineHeight: 1.6 },
  errorText: { margin: "8px 0 0", color: ERROR, fontSize: "14px", lineHeight: 1.6 },
  errorBox: {
    display: "grid",
    gap: "4px",
    margin: "10px 0 0",
    padding: "10px 12px",
    borderRadius: "10px",
    background: ERROR_SOFT,
    color: ERROR,
    fontSize: "14px",
    lineHeight: 1.55,
  },
  errorCode: {
    fontFamily: 'ui-monospace, "SF Mono", Consolas, monospace',
    fontSize: "14px",
    opacity: 0.75,
  },
  successBox: {
    margin: "10px 0 0",
    padding: "12px 14px",
    borderRadius: "12px",
    background: ACCENT_SOFT,
    color: ACCENT,
    fontSize: "14px",
    lineHeight: 1.6,
  },
  inlineRow: { display: "flex", gap: "8px", alignItems: "center", marginTop: "10px" },
  inlineInput: {
    flex: 1,
    minWidth: 0,
    height: "38px",
    padding: "0 12px",
    border: `1px solid ${LINE}`,
    borderRadius: "10px",
    background: CARD,
    color: INK,
    fontSize: "15px",
  },
  primary: {
    width: "100%",
    height: "44px",
    marginTop: "12px",
    border: "none",
    borderRadius: "999px",
    background: INK,
    color: "#fdfcfa",
    fontSize: "15px",
    fontWeight: 500,
    cursor: "pointer",
  },
  primarySmall: {
    flex: "none",
    height: "38px",
    padding: "0 16px",
    border: "none",
    borderRadius: "999px",
    background: INK,
    color: "#fdfcfa",
    fontSize: "14px",
    fontWeight: 500,
    cursor: "pointer",
  },
  disclosure: {
    marginTop: "18px",
    paddingTop: "14px",
    borderTop: `1px solid ${LINE}`,
  },
  summary: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "8px",
    cursor: "pointer",
  },
  summaryTitle: {
    fontFamily:
      '"Segoe UI Variable Display", "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif',
    fontSize: "16px",
    fontWeight: 600,
    color: INK,
  },
  summaryMeta: { color: MUTED, fontSize: "14px" },
  disclosureBody: { marginTop: "10px" },
  diag: {
    marginTop: "18px",
    paddingTop: "14px",
    borderTop: `1px dashed ${LINE}`,
  },
  diagSummary: {
    color: MUTED,
    fontSize: "14px",
    cursor: "pointer",
  },
  diagBody: { marginTop: "12px", display: "grid", gap: "12px" },
  diagList: { margin: 0, display: "grid", gap: "6px" },
  diagRow: { display: "grid", gridTemplateColumns: "88px 1fr", gap: "10px" },
  diagKey: { color: MUTED, fontSize: "14px" },
  diagValue: { margin: 0, color: INK_2, fontSize: "14px", overflowWrap: "anywhere" },
  diagField: { display: "grid", gap: "4px" },
  diagInput: {
    height: "34px",
    padding: "0 10px",
    border: `1px solid ${LINE}`,
    borderRadius: "8px",
    background: CARD,
    color: INK_2,
    fontSize: "14px",
  },
  diagHint: { margin: "6px 0 0", color: MUTED, fontSize: "14px", lineHeight: 1.55 },
  mono: { fontFamily: 'ui-monospace, "SF Mono", Consolas, monospace', fontSize: "14px" },
  monoSmall: {
    fontFamily: 'ui-monospace, "SF Mono", Consolas, monospace',
    fontSize: "14px",
    color: MUTED,
    overflowWrap: "anywhere",
  },
  statGrid: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px" },
  stat: { display: "grid", gap: "2px" },
  statLabel: { color: MUTED, fontSize: "14px" },
  statValue: { color: INK_2, fontSize: "14px", overflowWrap: "anywhere" },
  issueList: { display: "grid", gap: "6px" },
  issueRow: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px", fontSize: "14px" },
  issueCode: {
    color: ERROR,
    fontFamily: 'ui-monospace, "SF Mono", Consolas, monospace',
    fontSize: "14px",
  },
  seekBox: {
    display: "grid",
    gap: "8px",
    padding: "12px",
    borderRadius: "12px",
    background: "rgba(23, 22, 26, 0.03)",
  },
  seekTitle: { color: INK_2, fontSize: "14px", fontWeight: 600 },
  resultBox: { display: "grid", gap: "4px", padding: "10px", borderRadius: "10px", fontSize: "14px" },
  resultOk: { background: ACCENT_SOFT, color: ACCENT },
  resultFail: { background: ERROR_SOFT, color: ERROR },
  resultLine: { fontSize: "14px", lineHeight: 1.55, overflowWrap: "anywhere" },
  historyWrap: { marginTop: "4px" },
  historyTitle: { color: MUTED, fontSize: "14px", marginBottom: "4px" },
  historyTable: { width: "100%", borderCollapse: "collapse", fontSize: "14px" },
  th: {
    textAlign: "left",
    padding: "4px 4px",
    color: MUTED,
    fontWeight: 500,
    borderBottom: `1px solid ${LINE}`,
  },
  td: { padding: "4px 4px", color: INK_2, borderBottom: `1px solid ${LINE}` },
  segmentBlock: { display: "grid", gap: "8px" },
  segmentList: { display: "grid", gap: "2px" },
  segmentRow: {
    display: "grid",
    gridTemplateColumns: "52px 1fr",
    columnGap: "14px",
    alignItems: "baseline",
    padding: "7px 0",
    borderBottom: `1px solid ${LINE}`,
  },
  timeButton: {
    padding: "2px 0",
    border: "none",
    background: "none",
    color: ACCENT,
    fontFamily: 'ui-monospace, "SF Mono", Consolas, monospace',
    fontSize: "14px",
    textAlign: "left",
    cursor: "pointer",
  },
  segmentText: {
    color: INK_2,
    fontSize: "14px",
    lineHeight: 1.6,
    overflowWrap: "anywhere",
  },
};

