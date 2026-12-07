import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from "react";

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
}

const QUALITY_LABELS: Record<SubtitleQualityStatus, string> = {
  usable: "可用",
  warning: "警告",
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
  return sourceType === "uploaded_srt" ? "上传 SRT" : "上传 VTT";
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

export function LocalValidationSection({ session }: LocalValidationSectionProps) {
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
  const [sectionOpen, setSectionOpen] = useState(false);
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

  return (
    <section style={styles.section} aria-label="本地字幕验证">
      <button
        type="button"
        style={styles.sectionToggle}
        onClick={() => setSectionOpen((open) => !open)}
      >
        <span>本地字幕验证</span>
        <span style={styles.sectionToggleHint}>
          {track ? `${QUALITY_LABELS[track.quality.status]} · ${track.segments.length} 段` : "SRT / VTT"}
          {" · "}
          {sectionOpen ? "收起" : "展开"}
        </span>
      </button>

      {sectionOpen && (
        <div style={styles.sectionBody}>
          <div style={styles.fileRow}>
            <input
              type="file"
              accept=".srt,.vtt"
              onChange={handleFileChange}
              disabled={!hasIdentity}
              style={styles.fileInput}
              aria-label="选择本地 SRT 或 VTT 字幕"
            />
          </div>
          {selectedFile && (
            <p style={styles.selectedFile}>
              已选择：{selectedFile.name}（{formatFileSize(selectedFile.size)}）
            </p>
          )}
          <p style={styles.hint}>
            本地验证，不会上传字幕或提交 AI 分析。选择新文件会立即替换当前草稿，不追加合并。
          </p>

          {!hasIdentity && (
            <p style={styles.errorText}>当前页面尚未识别视频身份，不能加载字幕草稿。</p>
          )}

          {draftState.status === "parsing" && (
            <p style={styles.pendingText}>正在解析：{draftState.fileName}…</p>
          )}

          {draftState.status === "error" && (
            <div style={styles.errorBox}>
              <strong>{draftState.error.code}</strong>
              <span>{draftState.error.message}</span>
            </div>
          )}

          {draftState.status === "idle" && hasIdentity && (
            <p style={styles.muted}>
              尚未选择字幕。可选择自己有权使用的 SRT / VTT 文件进行本地验证。
            </p>
          )}

          {draftState.status === "ready" && track && (
            <>
              <div style={styles.qualityHeader}>
                <span
                  style={{
                    ...styles.qualityBadge,
                    ...(track.quality.status === "usable"
                      ? styles.qualityUsable
                      : track.quality.status === "warning"
                        ? styles.qualityWarning
                        : styles.qualityUnusable),
                  }}
                >
                  {QUALITY_LABELS[track.quality.status]}
                </span>
                <span style={styles.muted}>
                  {sourceLabel(track.sourceType)} · {draftState.fileName}
                </span>
              </div>

              {draftState.duplicate && (
                <p style={styles.duplicateText}>
                  检测到相同语义内容，未追加片段；仍以本次文件替换当前单轨草稿。
                </p>
              )}

              <div style={styles.statGrid}>
                <Stat label="有效片段" value={`${track.segments.length}`} />
                <Stat label="总块数" value={`${track.quality.totalBlocks}`} />
                <Stat label="隔离" value={`${track.quality.isolatedInvalidCount}`} />
                <Stat label="问题" value={`${track.quality.issues.length}`} />
                <Stat
                  label="信息比"
                  value={`${(track.quality.informativeCueRatio * 100).toFixed(1)}%`}
                />
                <Stat label="trackHash" value={track.trackHash.slice(0, 12)} mono />
              </div>

              {track.quality.issues.length > 0 && (
                <div style={styles.issueList}>
                  {(issuesExpanded
                    ? track.quality.issues
                    : track.quality.issues.slice(0, 5)
                  ).map((issue, index) => (
                    <div
                      key={`${issue.code}-${issue.sourceBlockIndex}-${index}`}
                      style={styles.issueRow}
                    >
                      <span style={styles.issueCode}>{issue.code}</span>
                      <span>
                        {issue.message}（块 {issue.sourceBlockIndex + 1}）
                      </span>
                    </div>
                  ))}
                  {track.quality.issues.length > 5 && (
                    <button
                      type="button"
                      style={styles.issueToggle}
                      onClick={() => setIssuesExpanded((expanded) => !expanded)}
                    >
                      {issuesExpanded
                        ? "收起问题"
                        : `展开全部（共 ${track.quality.issues.length} 条）`}
                    </button>
                  )}
                </div>
              )}

              {track.quality.status === "unusable" ? (
                <p style={styles.errorText}>
                  质量不可用：不显示“可分析”，也不提供证据 seek 列表。请检查字幕内容或更换文件。
                </p>
              ) : (
                <SegmentList
                  segments={track.segments}
                  visibleCount={visibleCount}
                  onShowMore={() => setVisibleCount((count) => count + 100)}
                  onSeek={(segment) =>
                    void requestSeek(segment.startSeconds, trackIdentity ?? undefined)
                  }
                />
              )}
            </>
          )}

          <div style={styles.seekBox}>
            <div style={styles.seekTitle}>TV-04 验证</div>
            <div style={styles.seekRow}>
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
                placeholder="目标秒数，例如 12.5"
                style={styles.seekInput}
                aria-label="TV-04 验证目标秒数"
                disabled={!hasIdentity}
              />
              <button
                type="button"
                style={styles.primaryButton}
                onClick={handleManualSeek}
                disabled={!hasIdentity}
              >
                跳转
              </button>
            </div>
            <p style={styles.hint}>
              按钮与 Enter 使用同一路径；连续提交由控制器串行化，以最后一次有效请求为准。只操作当前
              HTML5 播放器；不调用 play()，不改变用户原有暂停状态。成功标准为目标与实际误差 ≤ 1.5 秒。
            </p>

            {seekPending && <p style={styles.pendingText}>正在等待播放器完成 seek…</p>}

            {seekResult && (
              <div
                style={{
                  ...styles.resultBox,
                  ...(seekResult.success ? styles.resultOk : styles.resultFail),
                }}
              >
                <div style={styles.resultLine}>
                  目标 {formatClock(seekResult.targetSeconds)} · 实际{" "}
                  {seekResult.actualSeconds === null
                    ? "—"
                    : formatClock(seekResult.actualSeconds)}{" "}
                  · 误差{" "}
                  {seekResult.errorSeconds === null
                    ? "—"
                    : `${seekResult.errorSeconds.toFixed(3)}s`}
                </div>
                <div style={styles.resultLine}>
                  已定位 {seekResult.positionReached ? "是" : "否"} · 媒体就绪{" "}
                  {seekResult.mediaReady ? "是" : "否"} · 缓冲{" "}
                  {seekResult.buffering ? "是" : "否"} · 精确落点{" "}
                  {seekResult.exactLanding ? "是" : "否"} · 达标{" "}
                  {seekResult.withinTolerance ? "是" : "否"}
                </div>
                <div style={styles.resultLine}>
                  结果 <strong>{seekOutcomeLabel(seekResult)}</strong>
                </div>
                {seekResult.reason && (
                  <div style={styles.resultLine}>
                    原因：{REASON_LABELS[seekResult.reason]}
                  </div>
                )}
                <div style={styles.monoSmall}>
                  request #{seekResult.requestId} · generation {seekResult.generation} ·{" "}
                  {seekResult.pageVideoKey}
                </div>
              </div>
            )}

            {seekHistory.length > 0 && (
              <div style={styles.historyWrap}>
                <div style={styles.historyTitle}>本次页面 seek 记录（最近 30 条）</div>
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
                          {result.actualSeconds === null
                            ? "—"
                            : formatClock(result.actualSeconds)}
                        </td>
                        <td style={styles.td}>
                          {result.errorSeconds === null
                            ? "—"
                            : result.errorSeconds.toFixed(2)}
                        </td>
                        <td style={styles.td}>
                          {historyPositionLabel(result)}
                        </td>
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

          <div style={styles.serverBox}>
            <div style={styles.serverTitle}>服务端保存（Task B）</div>
            {authInfo === null && <p style={styles.muted}>正在检查扩展配对状态…</p>}

            {authInfo && authInfo.connected && (
              <div style={styles.serverStack}>
                <p style={styles.serverLine}>
                  已配对：{authInfo.clientName} · token {authInfo.tokenId.slice(0, 8)}…
                </p>
                <button
                  type="button"
                  style={styles.smallButton}
                  onClick={handleDisconnect}
                  disabled={serverBusy}
                >
                  断开扩展
                </button>
              </div>
            )}

            {authInfo && !authInfo.connected && (
              <div style={styles.serverStack}>
                <p style={styles.hint}>
                  先在 Web 登录并生成一次性配对码，再在这里填写 API 地址和配对码。
                </p>
                <label style={styles.serverField}>
                  <span>API 地址</span>
                  <input
                    value={apiBaseUrl}
                    onChange={(event) => setApiBaseUrl(event.currentTarget.value)}
                    style={styles.serverInput}
                    spellCheck={false}
                  />
                </label>
                <label style={styles.serverField}>
                  <span>配对码</span>
                  <input
                    value={pairingCode}
                    onChange={(event) => setPairingCode(event.currentTarget.value)}
                    style={styles.serverInput}
                    placeholder="Web 生成的 8 位配对码"
                    spellCheck={false}
                  />
                </label>
                <button
                  type="button"
                  style={styles.primaryButton}
                  onClick={handlePair}
                  disabled={serverBusy || !pairingCode.trim()}
                >
                  配对扩展
                </button>
              </div>
            )}

            {track && track.quality.status !== "unusable" && (
              <div style={styles.serverStack}>
                <button
                  type="button"
                  style={styles.primaryButton}
                  onClick={handleUpload}
                  disabled={serverBusy || !authInfo?.connected}
                >
                  {serverBusy ? "上传中…" : "保存字幕到服务端"}
                </button>
                <p style={styles.hint}>
                  只在你明确点击后上传；未配对会明确失败。不会自动提交 AI 分析。
                </p>
              </div>
            )}

            {track?.quality.status === "unusable" && (
              <p style={styles.errorText}>字幕质量不可用，禁止上传为证据。</p>
            )}

            {uploadResult && (
              <div style={styles.uploadResult}>
                <div>video_id：{uploadResult.videoId}</div>
                <div>track_id：{uploadResult.trackId}</div>
                <div>
                  片段 {uploadResult.segmentCount} · 视频
                  {uploadResult.videoIsNew ? "新建" : "复用"} · 字幕
                  {uploadResult.trackIsNew ? "新建" : "复用"}
                </div>
              </div>
            )}

            {serverError && <p style={styles.errorText}>{serverError}</p>}
          </div>
        </div>
      )}
    </section>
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
      <div style={styles.segmentHeader}>
        <span>证据片段</span>
        <span style={styles.muted}>
          显示 {visible.length} / {segments.length}
        </span>
      </div>
      <div style={styles.segmentList}>
        {visible.map((segment) => (
          <div key={segment.segmentId} style={styles.segmentRow}>
            <div style={styles.segmentMeta}>
              <span style={styles.monoSmall}>
                {formatClock(segment.startSeconds)} – {formatClock(segment.endSeconds)}
              </span>
              <button
                type="button"
                style={styles.smallButton}
                onClick={() => onSeek(segment)}
              >
                回到视频
              </button>
            </div>
            <div style={styles.segmentText}>{segment.normalizedText}</div>
            <details style={styles.rawDetails}>
              <summary style={styles.rawSummary}>查看原文</summary>
              <div style={styles.rawText}>{segment.rawText}</div>
            </details>
          </div>
        ))}
      </div>
      {remaining > 0 && (
        <button type="button" style={styles.moreButton} onClick={onShowMore}>
          显示更多（剩余 {remaining} 条）
        </button>
      )}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  section: {
    marginTop: "12px",
    borderTop: "1px solid #e1e9ec",
    paddingTop: "10px",
  },
  sectionToggle: {
    width: "100%",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "8px",
    border: "none",
    background: "transparent",
    padding: 0,
    cursor: "pointer",
    color: "#0f6f7a",
    fontSize: "13px",
    fontWeight: 700,
    textAlign: "left",
  },
  sectionToggleHint: { color: "#7a8791", fontSize: "11px", fontWeight: 400 },
  sectionBody: { marginTop: "8px", display: "grid", gap: "8px" },
  fileRow: { display: "flex" },
  fileInput: { width: "100%", fontSize: "11px", color: "#43535e" },
  selectedFile: { margin: 0, color: "#43535e", fontSize: "11px", wordBreak: "break-all" },
  hint: { margin: 0, color: "#7a8791", fontSize: "11px", lineHeight: 1.5 },
  muted: { margin: 0, color: "#7a8791", fontSize: "11px", lineHeight: 1.5 },
  pendingText: { margin: 0, color: "#8a5a00", fontSize: "12px" },
  errorText: { margin: 0, color: "#a12b23", fontSize: "12px", lineHeight: 1.5 },
  errorBox: {
    display: "grid",
    gap: "2px",
    padding: "8px 10px",
    borderRadius: "8px",
    background: "#fdf3f2",
    color: "#a12b23",
    fontSize: "12px",
  },
  qualityHeader: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" },
  qualityBadge: {
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 700,
  },
  qualityUsable: { background: "#e3f5f1", color: "#0b6b5f" },
  qualityWarning: { background: "#fff4df", color: "#8a5a00" },
  qualityUnusable: { background: "#fdeceb", color: "#a12b23" },
  duplicateText: { margin: 0, color: "#8a5a00", fontSize: "11px", lineHeight: 1.5 },
  statGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: "4px 8px",
    padding: "8px",
    borderRadius: "8px",
    background: "#f6f9fa",
  },
  stat: { display: "grid", gap: "1px", minWidth: 0 },
  statLabel: { color: "#7a8791", fontSize: "10px" },
  statValue: { color: "#1f2933", fontSize: "11px", wordBreak: "break-all" },
  issueList: { display: "grid", gap: "3px" },
  issueRow: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px", fontSize: "11px" },
  issueCode: { color: "#a12b23", fontFamily: "Consolas, monospace", fontSize: "10px" },
  issueToggle: {
    justifySelf: "start",
    border: "1px dashed #cfe0e3",
    background: "transparent",
    color: "#0f6f7a",
    borderRadius: "6px",
    padding: "2px 6px",
    fontSize: "10px",
    cursor: "pointer",
  },
  segmentBlock: { display: "grid", gap: "5px" },
  segmentHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    fontSize: "12px",
    fontWeight: 600,
  },
  segmentList: {
    maxHeight: "230px",
    overflowY: "auto",
    border: "1px solid #e1e9ec",
    borderRadius: "8px",
    background: "#fbfdfd",
  },
  segmentRow: {
    padding: "6px 8px",
    borderBottom: "1px solid #edf2f4",
    display: "grid",
    gap: "2px",
  },
  segmentMeta: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "8px",
  },
  segmentText: {
    color: "#1f2933",
    fontSize: "11px",
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  rawDetails: { marginTop: "1px" },
  rawSummary: { color: "#7a8791", fontSize: "10px", cursor: "pointer" },
  rawText: {
    marginTop: "2px",
    padding: "4px 6px",
    borderRadius: "4px",
    background: "#f4f7f8",
    color: "#43535e",
    fontSize: "10px",
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  smallButton: {
    border: "1px solid #cfe0e3",
    background: "#eef4f6",
    color: "#0f6f7a",
    borderRadius: "6px",
    padding: "1px 6px",
    fontSize: "10px",
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  moreButton: {
    border: "1px dashed #cfe0e3",
    background: "transparent",
    color: "#0f6f7a",
    borderRadius: "6px",
    padding: "4px 8px",
    fontSize: "11px",
    cursor: "pointer",
  },
  seekBox: {
    marginTop: "4px",
    paddingTop: "8px",
    borderTop: "1px dashed #d9e2e8",
    display: "grid",
    gap: "6px",
  },
  seekTitle: { fontSize: "12px", fontWeight: 700, color: "#0f6f7a" },
  seekRow: { display: "flex", gap: "6px" },
  seekInput: {
    flex: 1,
    minWidth: 0,
    border: "1px solid #c8d4dc",
    borderRadius: "6px",
    padding: "5px 8px",
    fontSize: "12px",
  },
  primaryButton: {
    border: "none",
    borderRadius: "6px",
    background: "#0f6f7a",
    color: "#ffffff",
    padding: "5px 12px",
    fontSize: "12px",
    fontWeight: 600,
    cursor: "pointer",
  },
  resultBox: {
    display: "grid",
    gap: "2px",
    padding: "8px 10px",
    borderRadius: "8px",
    fontSize: "11px",
  },
  resultOk: { background: "#eef7f5", color: "#0b6b5f" },
  resultFail: { background: "#fdf3f2", color: "#a12b23" },
  resultLine: { lineHeight: 1.5 },
  mono: { fontFamily: "Consolas, 'Courier New', monospace", fontSize: "11px" },
  monoSmall: { fontFamily: "Consolas, 'Courier New', monospace", fontSize: "10px" },
  historyWrap: { display: "grid", gap: "4px", overflowX: "auto" },
  historyTitle: { fontSize: "11px", fontWeight: 600, color: "#43535e" },
  historyTable: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "10px",
    tableLayout: "fixed",
  },
  serverBox: {
    marginTop: "4px",
    paddingTop: "8px",
    borderTop: "1px dashed #d9e2e8",
    display: "grid",
    gap: "6px",
  },
  serverTitle: { fontSize: "12px", fontWeight: 700, color: "#0f6f7a" },
  serverStack: { display: "grid", gap: "6px" },
  serverLine: { margin: 0, color: "#43535e", fontSize: "11px", wordBreak: "break-all" },
  serverField: { display: "grid", gap: "2px", color: "#61707b", fontSize: "10px" },
  serverInput: {
    width: "100%",
    border: "1px solid #c8d4dc",
    borderRadius: "6px",
    padding: "5px 7px",
    fontSize: "11px",
    color: "#1f2933",
  },
  uploadResult: {
    display: "grid",
    gap: "2px",
    padding: "7px 9px",
    borderRadius: "8px",
    background: "#eef7f5",
    color: "#0b6b5f",
    fontSize: "10px",
    wordBreak: "break-all",
  },
  th: {
    textAlign: "left",
    color: "#7a8791",
    fontWeight: 600,
    borderBottom: "1px solid #e1e9ec",
    padding: "2px 3px",
  },
  td: {
    color: "#43535e",
    borderBottom: "1px solid #edf2f4",
    padding: "2px 3px",
    wordBreak: "break-word",
  },
};
