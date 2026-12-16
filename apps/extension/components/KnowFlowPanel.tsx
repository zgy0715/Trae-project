import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";

import type { ExtensionInfo, VideoContext } from "@knowflow/contracts";

import { pageObservationSignature, readPageObservation } from "../adapters/bilibili-dom";
import { createBilibiliAdapter } from "../adapters/bilibili";
import {
  detectSubtitleAvailability,
  type SubtitleAvailability,
} from "../adapters/bilibili-subtitle";
import type { IdentityResolution } from "../adapters/types";
import { VideoContextSession } from "../lib/video-context-session";
import {
  LocalSeekController,
  type LocalSeekResult,
  type SeekablePlayer,
} from "../lib/player-seek";
import {
  assessPageTrackCoverage,
  buildPageTrack,
  parseSubtitleFile,
  SubtitleDraftController,
  type DraftIdentity,
  type SubtitleDraftState,
  type SubtitleQualityStatus,
} from "../lib/subtitles";
import { readPageSubtitles } from "../lib/page-subtitles";
import { readProgressSnapshot } from "../lib/progress-reporter";
import {
  contextToPayload,
  DEFAULT_API_BASE_URL,
  trackToPayload,
  type ExtensionResponse,
  type PublicAuth,
} from "../lib/extension-auth";
import { formatClock, formatFileSize } from "../lib/format";
import { AnalysisPanel } from "./AnalysisPanel";
import { FavoritesPanel } from "./FavoritesPanel";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { styles } from "./panel-styles";

const adapter = createBilibiliAdapter();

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

interface PanelState {
  generation: number;
  context: VideoContext | null;
  resolution: IdentityResolution;
}

interface ExtensionInfoResponse {
  data?: ExtensionInfo;
  requestId?: string;
}

function buildState(session: VideoContextSession): PanelState {
  return {
    generation: session.generation,
    context: session.currentContext,
    resolution: session.currentResolution,
  };
}

function playerLabel(context: VideoContext): string {
  if (context.playerState === "ready") {
    return "视频已准备好";
  }
  return context.playerState === "loading" ? "视频加载中" : "等待视频加载";
}

function captureIdentity(session: VideoContextSession): DraftIdentity | null {
  const context = session.currentContext;
  if (!context) {
    return null;
  }
  return { generation: session.generation, pageVideoKey: context.pageVideoKey };
}

type Tab = "analysis" | "subtitle" | "favorites" | "diagnostics";

interface PanelBodyProps {
  session: VideoContextSession;
  context: VideoContext | null;
  version: string;
  backgroundStatus: string;
  generation: number;
}

function PanelBody({ session, context, version, backgroundStatus, generation }: PanelBodyProps) {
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

  const [tab, setTab] = useState<Tab>("analysis");
  const [draftState, setDraftState] = useState<SubtitleDraftState>(() =>
    draftController.getState(),
  );
  // TV-05 保底路径：只检测页面字幕入口是否可见，供用户判断要不要改走上传。
  const [subtitleAvailability, setSubtitleAvailability] =
    useState<SubtitleAvailability>(() => detectSubtitleAvailability());
  const [seekResult, setSeekResult] = useState<LocalSeekResult | null>(null);
  const [seekPending, setSeekPending] = useState(false);
  const [seekHistory, setSeekHistory] = useState<LocalSeekResult[]>([]);
  const [seekNotice, setSeekNotice] = useState<{ success: boolean; text: string } | null>(null);
  const seekNoticeTimer = useRef<number | null>(null);
  const [manualTarget, setManualTarget] = useState("");
  const [visibleCount, setVisibleCount] = useState(50);
  const [issuesExpanded, setIssuesExpanded] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ name: string; size: number } | null>(null);
  const [authInfo, setAuthInfo] = useState<PublicAuth | { connected: false } | null>(null);
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_BASE_URL);
  const [pairingCode, setPairingCode] = useState("");
  const [serverBusy, setServerBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pageReadBusy, setPageReadBusy] = useState(false);
  const [pageReadError, setPageReadError] = useState<string | null>(null);
  const [pageReadErrorCode, setPageReadErrorCode] = useState<string | null>(null);
  const pairingBlockRef = useRef<HTMLDivElement | null>(null);
  const pairingInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // 读取并解析：读完后让 AnalysisPanel 自动开始一次，避免第二次点击。
  const [autoStartSignal, setAutoStartSignal] = useState(0);
  const [uploadResult, setUploadResult] = useState<{
    videoId: string;
    segmentCount: number;
    videoIsNew: boolean;
  } | null>(null);
  const mountedRef = useRef(true);
  const seekEpochRef = useRef(0);

  useEffect(() => {
    const unsubscribe = draftController.subscribe(setDraftState);
    return unsubscribe;
  }, [draftController]);

  useEffect(() => {
    setSubtitleAvailability(detectSubtitleAvailability());
    const intervalId = window.setInterval(() => {
      setSubtitleAvailability((previous) => {
        const next = detectSubtitleAvailability();
        return next.reason === previous.reason ? previous : next;
      });
    }, 2000);
    return () => window.clearInterval(intervalId);
  }, [context?.pageVideoKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      draftController.invalidate();
      seekController.invalidate();
      if (seekNoticeTimer.current !== null) {
        window.clearTimeout(seekNoticeTimer.current);
      }
    };
  }, [draftController, seekController]);

  const track = draftState.status === "ready" ? draftState.track : null;
  const trackIdentity = draftState.status === "ready" ? draftState.identity : null;

  useEffect(() => {
    setVisibleCount(50);
    setIssuesExpanded(false);
  }, [track?.trackHash]);

  const hasIdentity = Boolean(session.currentContext);
  const connected = Boolean(authInfo && "connected" in authInfo && authInfo.connected);
  const authSessionKey = authInfo?.connected ? authInfo.tokenId : "unpaired";
  const previousAuthSession = useRef(authSessionKey);
  const pairingKnown = authInfo !== null;
  const authStatusRequest = useRef(0);

  // 未配对时进入字幕页，把配对块滚到可视区并聚焦输入框，不让“去配对”落在折叠线下。
  useEffect(() => {
    if (tab !== "subtitle" || !pairingKnown || connected) return;
    const raf = window.requestAnimationFrame(() => {
      pairingBlockRef.current?.scrollIntoView({ block: "center" });
      pairingInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [tab, pairingKnown, connected]);

  useEffect(() => {
    if (previousAuthSession.current !== "unpaired" && previousAuthSession.current !== authSessionKey) {
      draftController.invalidate();
      setSelectedFile(null);
      setUploadResult(null);
      setAutoStartSignal(0);
    }
    previousAuthSession.current = authSessionKey;
  }, [authSessionKey, draftController]);

  const refreshAuthStatus = useCallback(async () => {
    const requestId = ++authStatusRequest.current;
    try {
      const response = (await browser.runtime.sendMessage({
        type: "GET_AUTH_STATUS",
        requestId: crypto.randomUUID(),
      })) as ExtensionResponse;
      if (!mountedRef.current || requestId !== authStatusRequest.current) return;
      setAuthInfo(response?.ok ? (response.data as PublicAuth | { connected: false }) : { connected: false });
    } catch {
      if (mountedRef.current && requestId === authStatusRequest.current) setAuthInfo({ connected: false });
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
    const changed = (_changes: unknown, area: string) => {
      if (area === "local") void refreshAuthStatus();
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, [refreshAuthStatus]);

  const requestSeek = useCallback(
    async (targetSeconds: number, expectedIdentity?: DraftIdentity) => {
      const epoch = seekEpochRef.current;
      setSeekPending(true);
      setSeekResult(null);
      const result = await seekController.seek(targetSeconds, expectedIdentity);
      if (!mountedRef.current || epoch !== seekEpochRef.current) {
        return;
      }
      const isLatest = seekController.isLatestRequest(result.requestId);
      if (!isLatest || !result.requestCurrent) {
        const staleResult: LocalSeekResult =
          result.requestCurrent && !isLatest
            ? { ...result, requestCurrent: false, success: false, reason: "STALE_REQUEST" }
            : result;
        setSeekHistory((history) => [staleResult, ...history].slice(0, 30));
        return;
      }
      setSeekPending(false);
      setSeekResult(result);
      setSeekHistory((history) => [result, ...history].slice(0, 30));
      const text = result.success
        ? `已跳到 ${formatClock(result.actualSeconds ?? targetSeconds)}`
        : `跳转失败${result.reason ? `：${REASON_LABELS[result.reason]}` : ""}`;
      setSeekNotice({ success: result.success, text });
      if (seekNoticeTimer.current !== null) {
        window.clearTimeout(seekNoticeTimer.current);
      }
      seekNoticeTimer.current = window.setTimeout(() => setSeekNotice(null), 2400);
    },
    [seekController],
  );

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
    if (draftState.status !== "ready" || !trackIdentity || !session.currentContext) {
      return;
    }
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
        track: trackToPayload(draftState.track, draftState.fileName),
      })) as ExtensionResponse;
      if (!mountedRef.current) {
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
      const data = response.data as { videoId: string; segmentCount: number; videoIsNew: boolean };
      setUploadResult(data);
      setTab("analysis");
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

  const handleReadPageSubtitles = async (thenAnalyze: boolean) => {
    if (!connected) {
      setServerError("扩展还没配对，先在 Web 设置生成配对码。");
      return;
    }
    const identity = captureIdentity(session);
    if (!identity || !session.currentContext) {
      setPageReadError("当前页面还没识别出视频身份，等页面加载完再试。");
      return;
    }
    setPageReadBusy(true);
    setPageReadError(null);
    setPageReadErrorCode(null);
    setServerError(null);
    try {
      const result = await readPageSubtitles();
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        setPageReadErrorCode(result.code);
        setPageReadError(result.message);
        return;
      }
      const context = session.currentContext;
      if (
        !context ||
        !result.bvid ||
        result.bvid !== context.platformVideoId ||
        (result.part && result.part !== context.partKey)
      ) {
        setPageReadError("页面已经切换，读取到的字幕不属于当前视频，请重试。");
        return;
      }
      const player = document.querySelector<HTMLVideoElement>("video");
      const coverage = assessPageTrackCoverage(
        result.segments[result.segments.length - 1]?.end ?? null,
        player && Number.isFinite(player.duration) ? player.duration : null,
      );
      if (!coverage.plausible) {
        setPageReadError(
          `读取到的字幕结束于 ${formatClock(coverage.lastEndSeconds ?? 0)}，视频时长约 ${formatClock(
            coverage.durationSeconds ?? 0,
          )}，字幕和视频对不上，可能读到了别的视频。请重新读取，或上传 SRT / VTT。`,
        );
        return;
      }
      const track = await buildPageTrack(result);
      if (!mountedRef.current) {
        return;
      }
      const accepted = draftController.acceptTrack(
        track,
        `page-subtitle-${result.lang}.json`,
        identity,
      );
      if (!accepted) {
        return;
      }
      setSelectedFile(null);
      seekController.invalidate();
      setSeekResult(null);
      setSeekPending(false);
      setSeekHistory([]);
      if (thenAnalyze) {
        setTab("analysis");
        setAutoStartSignal((value) => value + 1);
      }
    } finally {
      if (mountedRef.current) {
        setPageReadBusy(false);
      }
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) {
      return;
    }
    setPageReadError(null);
    setPageReadErrorCode(null);
    seekEpochRef.current += 1;
    setSelectedFile({ name: file.name, size: file.size });
    seekController.invalidate();
    setSeekResult(null);
    setSeekPending(false);
    setSeekHistory([]);
    void draftController.selectFile(file, captureIdentity(session));
  };

  const quality = track?.quality ?? null;
  const segmentCount = track?.segments.length ?? 0;
  const fileName = draftState.status === "ready" ? draftState.fileName : "";

  return (
    <>
      <div style={styles.tabs}>
        {(
          [
            ["analysis", "解析"],
            ["subtitle", "字幕"],
            ["favorites", "收藏夹"],
            ["diagnostics", "更多"],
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

      {seekNotice && (
        <div
          role="status"
          style={{
            ...styles.seekToast,
            ...(seekNotice.success ? styles.seekToastOk : styles.seekToastError),
          }}
        >
          {seekNotice.text}
        </div>
      )}

      {tab === "analysis" && (
        <AnalysisPanel
          key={authSessionKey}
          session={session}
          draftState={draftState}
          connected={connected}
          autoStartSignal={autoStartSignal}
          onSeek={(seconds) => void requestSeek(seconds)}
          onGoSubtitle={() => setTab("subtitle")}
          onReadSubtitles={() => { setTab("subtitle"); void handleReadPageSubtitles(true); }}
          onAutoStartHandled={() => setAutoStartSignal(0)}
        />
      )}

      {tab === "subtitle" && (
        <div style={styles.body}>
          <div style={styles.block}>
            <div style={styles.blockHead}>
              <span style={styles.blockTitle}>页面字幕</span>
              <span style={styles.spacer} />
              <span style={styles.pill}>登录态读取</span>
            </div>
            <p style={styles.note}>
              用你的 B 站登录状态读取当前页字幕，只存进本地知识库；没有字幕或读取失败时仍可上传。
            </p>
            {!connected && <p style={styles.note}>先完成上方配对，再读取字幕；也可以直接上传字幕文件。</p>}
            <button
              type="button"
              style={{ ...styles.primary, opacity: pageReadBusy || !connected ? 0.6 : 1 }}
              onClick={() => void handleReadPageSubtitles(true)}
              disabled={pageReadBusy || !connected}
            >
              {pageReadBusy ? "正在读取…" : "读取并解析"}
            </button>
            <button
              type="button"
              style={styles.secondary}
              onClick={() => void handleReadPageSubtitles(false)}
              disabled={pageReadBusy || !connected}
            >
              只读取，稍后解析
            </button>
            {pageReadError && <p style={styles.errorText}>{pageReadError}</p>}
            {pageReadErrorCode === "LOGIN_REQUIRED" && (
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                <a
                  style={styles.secondary}
                  href="https://passport.bilibili.com/login"
                  target="_blank"
                  rel="noreferrer"
                >
                  去 B 站登录
                </a>
                <button
                  type="button"
                  style={styles.secondary}
                  onClick={() => {
                    fileInputRef.current?.scrollIntoView({ block: "center" });
                    fileInputRef.current?.click();
                  }}
                >
                  改用上传字幕
                </button>
              </div>
            )}
          </div>

          <div style={styles.block}>
            <div style={styles.blockHead}>
              <span style={styles.blockTitle}>字幕文件</span>
              <span style={styles.spacer} />
              {quality ? (
                <span
                  style={quality.status === "usable" ? styles.pillOk : styles.pillWarn}
                >
                  {QUALITY_LABELS[quality.status]}
                </span>
              ) : (
                <span style={styles.pill}>未选择</span>
              )}
            </div>

            {track ? (
              <p style={styles.note}>
                {selectedFile?.name ?? fileName} ·{" "}
                {track.sourceType === "uploaded_srt" ? "SRT" : "VTT"} · {segmentCount} 段
                {selectedFile ? ` · ${formatFileSize(selectedFile.size)}` : ""}
              </p>
            ) : (
              <p style={styles.note}>
                选一份你自己有权限使用的字幕文件。只读本地文件，不会自动上传。
              </p>
            )}

            <label style={styles.fileLabel}>
              <input
                ref={fileInputRef}
                type="file"
                accept=".srt,.vtt"
                onChange={handleFileChange}
                disabled={!hasIdentity}
                style={styles.hiddenInput}
                aria-label="选择本地 SRT 或 VTT 字幕"
              />
              {track ? "换一个字幕文件" : "选择 SRT / VTT 文件"}
            </label>

            {!hasIdentity && (
              <p style={styles.errorText}>当前页面还没识别出视频，不能加载字幕。</p>
            )}
            {hasIdentity && !track && (
              <p style={styles.note}>{subtitleAvailability.message}</p>
            )}
            {draftState.status === "parsing" && (
              <p style={styles.note}>正在解析 {draftState.fileName}…</p>
            )}
            {draftState.status === "error" && (
              <p style={styles.errorText}>
                {draftState.error.message}（{draftState.error.code}）
              </p>
            )}
            {quality?.status === "unusable" && (
              <p style={styles.errorText}>这份字幕质量不可用，不能作为证据保存。</p>
            )}
          </div>

          {track && quality && quality.status !== "unusable" && (
            <div style={styles.block}>
              <div style={styles.blockHead}>
                <span style={styles.blockTitle}>字幕片段</span>
                <span style={styles.spacer} />
                <span style={styles.pill}>{segmentCount} 段</span>
              </div>
              <div>
                {track.segments.slice(0, visibleCount).map((segment) => (
                  <button
                    key={segment.segmentId}
                    type="button"
                    style={{ ...styles.row, textAlign: "left" }}
                    onClick={() =>
                      void requestSeek(segment.startSeconds, trackIdentity ?? undefined)
                    }
                  >
                    <span style={styles.rowHead}>
                      <span style={styles.time}>{formatClock(segment.startSeconds)}</span>
                      <span style={styles.rowText}>{segment.normalizedText}</span>
                    </span>
                  </button>
                ))}
                {track.segments.length > visibleCount && (
                  <button
                    type="button"
                    style={styles.linkButton}
                    onClick={() => setVisibleCount((count) => count + 50)}
                  >
                    再显示 50 段
                  </button>
                )}
              </div>
            </div>
          )}

          <div
            ref={pairingBlockRef}
            style={{ ...styles.block, order: pairingKnown && !connected ? -1 : 0 }}
          >
            <div style={styles.blockHead}>
              <span style={styles.blockTitle}>账号</span>
              <span style={styles.spacer} />
              {pairingKnown && (
                <span style={connected ? styles.pillOk : styles.pill}>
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
                <div style={{ display: "flex", gap: "6px" }}>
                  <input
                    ref={pairingInputRef}
                    value={pairingCode}
                    onChange={(event) => setPairingCode(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        void handlePair();
                      }
                    }}
                    placeholder="配对码"
                    style={styles.input}
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    style={styles.secondary}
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
                style={styles.secondary}
                onClick={() => void handleUpload()}
                disabled={serverBusy}
              >
                {serverBusy ? "正在保存…" : "只保存字幕，暂不解析"}
              </button>
            )}

            {uploadResult && (
              <p style={styles.okText}>
                已保存 {uploadResult.segmentCount} 段字幕
                {uploadResult.videoIsNew ? "，视频已建档" : ""}。可以在「解析」页一键解析。
              </p>
            )}
            {serverError && <p style={styles.errorText}>{serverError}</p>}
          </div>
        </div>
      )}

      {tab === "favorites" && <FavoritesPanel key={authSessionKey} connected={connected} />}

      {tab === "diagnostics" && (
        <div style={styles.body}>
          <dl style={styles.kv}>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>BV 号</dt>
              <dd style={{ ...styles.kvValue, ...styles.mono }}>
                {context?.platformVideoId ?? "—"}
              </dd>
            </div>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>分 P</dt>
              <dd style={styles.kvValue}>
                {context ? `P${context.partNumber ?? context.partKey}` : "—"}
              </dd>
            </div>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>video_key</dt>
              <dd style={{ ...styles.kvValue, ...styles.mono }}>
                {context?.pageVideoKey ?? "—"}
              </dd>
            </div>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>播放器</dt>
              <dd style={styles.kvValue}>{context?.playerState ?? "—"}</dd>
            </div>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>页面代次</dt>
              <dd style={{ ...styles.kvValue, ...styles.mono }}>{generation}</dd>
            </div>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>扩展版本</dt>
              <dd style={styles.kvValue}>v{version}</dd>
            </div>
            <div style={styles.kvRow}>
              <dt style={styles.kvKey}>Background</dt>
              <dd style={styles.kvValue}>{backgroundStatus}</dd>
            </div>
          </dl>

          <label style={{ display: "grid", gap: "4px" }}>
            <span style={styles.kvKey}>API 地址</span>
            <input
              value={apiBaseUrl}
              onChange={(event) => setApiBaseUrl(event.currentTarget.value)}
              style={{ ...styles.input, ...styles.mono }}
              spellCheck={false}
            />
          </label>

          {connected && (
            <button
              type="button"
              style={styles.danger}
              onClick={() => void handleDisconnect()}
              disabled={serverBusy}
            >
              断开配对
            </button>
          )}

          {quality && (
            <div style={styles.box}>
              <dl style={styles.kv}>
                <div style={styles.kvRow}>
                  <dt style={styles.kvKey}>有效片段</dt>
                  <dd style={styles.kvValue}>{segmentCount}</dd>
                </div>
                <div style={styles.kvRow}>
                  <dt style={styles.kvKey}>总块数</dt>
                  <dd style={styles.kvValue}>{quality.totalBlocks}</dd>
                </div>
                <div style={styles.kvRow}>
                  <dt style={styles.kvKey}>问题</dt>
                  <dd style={styles.kvValue}>{quality.issues.length}</dd>
                </div>
                <div style={styles.kvRow}>
                  <dt style={styles.kvKey}>信息比</dt>
                  <dd style={styles.kvValue}>
                    {(quality.informativeCueRatio * 100).toFixed(1)}%
                  </dd>
                </div>
                <div style={styles.kvRow}>
                  <dt style={styles.kvKey}>trackHash</dt>
                  <dd style={{ ...styles.kvValue, ...styles.mono }}>
                    {track ? track.trackHash.slice(0, 12) : "—"}
                  </dd>
                </div>
              </dl>

              {quality.issues.length > 0 && (
                <div style={{ display: "grid", gap: "4px" }}>
                  {(issuesExpanded ? quality.issues : quality.issues.slice(0, 5)).map(
                    (issue, index) => (
                      <p key={`${issue.code}-${issue.sourceBlockIndex}-${index}`} style={styles.note}>
                        <span style={styles.mono}>{issue.code}</span> · {issue.message}（块{" "}
                        {issue.sourceBlockIndex + 1}）
                      </p>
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
            </div>
          )}

          <div style={styles.box}>
            <span style={styles.blockTitle}>跳转测试</span>
            <div style={{ display: "flex", gap: "6px" }}>
              <input
                type="number"
                min={0}
                step={0.001}
                value={manualTarget}
                onChange={(event) => setManualTarget(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    void requestSeek(manualTarget.trim() === "" ? Number.NaN : Number(manualTarget));
                  }
                }}
                placeholder="目标秒数，如 12.5"
                style={styles.input}
                aria-label="跳转测试目标秒数"
                disabled={!hasIdentity}
              />
              <button
                type="button"
                style={styles.secondary}
                onClick={() =>
                  void requestSeek(manualTarget.trim() === "" ? Number.NaN : Number(manualTarget))
                }
                disabled={!hasIdentity}
              >
                跳转
              </button>
            </div>
            <p style={styles.note}>
              只操作当前 HTML5 播放器，不调用 play()，不改你的暂停状态。容差 1.5 秒。
            </p>

            {seekPending && <p style={styles.note}>等待播放器完成跳转…</p>}

            {seekResult && (
              <div style={styles.box}>
                <p style={styles.note}>
                  目标 {formatClock(seekResult.targetSeconds)} · 实际{" "}
                  {seekResult.actualSeconds === null ? "—" : formatClock(seekResult.actualSeconds)}{" "}
                  · 误差{" "}
                  {seekResult.errorSeconds === null
                    ? "—"
                    : `${seekResult.errorSeconds.toFixed(3)}s`}
                </p>
                <p style={seekResult.success ? styles.okText : styles.errorText}>
                  {seekResult.success ? "跳转成功" : "跳转失败"}
                  {seekResult.reason ? ` · ${REASON_LABELS[seekResult.reason]}` : ""}
                </p>
              </div>
            )}

            {seekHistory.length > 0 && (
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>目标</th>
                    <th style={styles.th}>实际</th>
                    <th style={styles.th}>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {seekHistory.map((result) => (
                    <tr key={result.requestId}>
                      <td style={styles.td}>{formatClock(result.targetSeconds)}</td>
                      <td style={styles.td}>
                        {result.actualSeconds === null ? "—" : formatClock(result.actualSeconds)}
                      </td>
                      <td style={styles.td}>
                        {result.requestCurrent ? (result.success ? "成功" : "失败") : "被取代"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export function KnowFlowPanel() {
  const sessionRef = useRef<VideoContextSession | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const panelContentRef = useRef<HTMLDivElement | null>(null);
  if (sessionRef.current === null) {
    sessionRef.current = new VideoContextSession(adapter);
  }

  const [panelState, setPanelState] = useState<PanelState>(() =>
    buildState(sessionRef.current as VideoContextSession),
  );
  const [collapsed, setCollapsed] = useState(false);
  const [extensionInfo, setExtensionInfo] = useState<ExtensionInfo | "unavailable" | null>(null);

  useEffect(() => {
    const session = sessionRef.current;
    if (!session) {
      return;
    }

    let lastSignature = "";
    let disposed = false;

    const tick = () => {
      if (disposed) {
        return;
      }
      const observation = readPageObservation();
      const signature = pageObservationSignature(observation);
      if (signature === lastSignature) {
        return;
      }
      lastSignature = signature;
      const transition = session.applyObservation(observation);
      if (transition.changed) {
        setPanelState(buildState(session));
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 600);
    window.addEventListener("popstate", tick);
    window.addEventListener("hashchange", tick);

    const titleElement = document.querySelector("title");
    const titleObserver = titleElement ? new MutationObserver(tick) : null;
    titleObserver?.observe(titleElement as Node, { childList: true });

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.removeEventListener("popstate", tick);
      window.removeEventListener("hashchange", tick);
      titleObserver?.disconnect();
    };
  }, []);

  // 播放进度：面板收起也照常上报（组件仍挂载），供 Web 首页“继续看”使用。
  // 只读播放器位置，不 play/pause；未建档的视频由 Background 直接跳过。
  useEffect(() => {
    const report = () => {
      const context = sessionRef.current?.currentContext;
      const snapshot = readProgressSnapshot(
        document.querySelector<HTMLVideoElement>("video"),
      );
      if (!context || !snapshot) {
        return;
      }
      void browser.runtime
        .sendMessage({
          type: "REPORT_PROGRESS",
          requestId: crypto.randomUUID(),
          videoKey: context.pageVideoKey,
          positionSeconds: snapshot.positionSeconds,
          durationSeconds: snapshot.durationSeconds,
        })
        .catch(() => {
          // 进度上报是尽力而为，失败不影响播放与面板。
        });
    };
    const intervalId = window.setInterval(report, 15_000);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        report();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", report);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", report);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    browser.runtime
      .sendMessage({ type: "GET_EXTENSION_INFO", requestId: crypto.randomUUID() })
      .then((response: ExtensionInfoResponse) => {
        if (!cancelled) {
          setExtensionInfo(response?.data ?? "unavailable");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExtensionInfo("unavailable");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const context = panelState.context;
  const version = extensionInfo && extensionInfo !== "unavailable" ? extensionInfo.version : "—";
  const backgroundStatus =
    extensionInfo === null ? "检测中" : extensionInfo === "unavailable" ? "未连接" : "运行中";

  if (collapsed) {
    return (
      <>
        <PanelStyles />
        <button
          type="button"
          style={styles.collapsedButton}
          onClick={() => setCollapsed(false)}
          aria-label="展开 KnowFlow 面板"
        >
          <span style={styles.collapsedMark} aria-hidden="true">
            K
          </span>
          KnowFlow
        </button>
      </>
    );
  }

  return (
    <>
      <PanelStyles />
      <section
        ref={panelRef}
        className="kf-panel"
        style={styles.panel}
        aria-label="KnowFlow 面板"
      >
        <OverlayScrollbar scrollRef={panelRef} contentRef={panelContentRef} />
        <div ref={panelContentRef}>
          <header style={styles.header}>
            <span style={styles.mark} aria-hidden="true">
              K
            </span>
            <span style={styles.brand}>KnowFlow</span>
            <span style={styles.spacer} />
            <button
              type="button"
              style={styles.iconButton}
              onClick={() => setCollapsed(true)}
              aria-label="收起面板"
              title="收起"
            >
              ✕
            </button>
          </header>

          {context ? (
            <div style={styles.video}>
              <p style={styles.videoEyebrow}>当前视频 · P{context.partNumber ?? context.partKey}</p>
              <h1 style={styles.videoTitle}>{context.title || "标题尚未获得"}</h1>
              <p style={styles.videoMeta}>
                <span
                  style={context.playerState === "ready" ? styles.dot : styles.dotIdle}
                  aria-hidden="true"
                />
                <span>{playerLabel(context)}</span>
              </p>
            </div>
          ) : (
            <div style={styles.video}>
              <p style={styles.note}>
                {panelState.resolution.status === "ready"
                  ? "正在识别视频…"
                  : panelState.resolution.message || "当前页面不是受支持的 B 站视频页。"}
              </p>
            </div>
          )}

          <PanelBody
            key={`${panelState.generation}:${context?.pageVideoKey ?? "none"}`}
            session={sessionRef.current as VideoContextSession}
            context={context}
            version={version}
            backgroundStatus={backgroundStatus}
            generation={panelState.generation}
          />
        </div>
      </section>
    </>
  );
}

function PanelStyles() {
  return (
    <style>{`
      :host { all: initial; }
      * { box-sizing: border-box; }
      button, input, select, textarea { font-family: inherit; }
      button {
        appearance: none;
        background: none;
        border: 1px solid transparent;
        margin: 0;
        cursor: pointer;
        color: inherit;
        text-align: inherit;
      }
      button { transition: opacity .14s ease, background-color .14s ease, transform .14s ease, border-color .14s ease; }
      button:not(:disabled):hover { opacity: .94; }
      button:not(:disabled):active { transform: scale(.98); }
      button:disabled { opacity: .45; cursor: default; }
      :focus-visible { outline: 2px solid rgba(31, 75, 255, .6); outline-offset: 3px; }
      .kf-panel { scrollbar-width: none; }
      .kf-panel::-webkit-scrollbar { width: 0; height: 0; }
      input:focus, select:focus { outline: 2px solid rgba(31, 75, 255, .25); outline-offset: 1px; }
      p { margin-block: 0; }
      input, select { min-width: 0; transition: border-color .14s ease, box-shadow .14s ease; }
      button, a { -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
      [role="status"] { animation: kf-feedback-in .18s ease both; }
      @keyframes kf-feedback-in { from { opacity: 0; transform: translateY(3px); } }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
    `}</style>
  );
}
