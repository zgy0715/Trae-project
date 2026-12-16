import type {
  JobInfo,
  KnowledgeBaseSummary,
  LearningResult,
  QaResponse,
  QaScope,
  VideoContext,
  VideoImportItem,
  VideoImportResult,
  VideoListItem,
} from "@knowflow/contracts";

import type { SubtitleTrack } from "./subtitles";

const STORAGE_KEY = "knowflow.extension.auth.v1";

/** 公网部署的 API 地址；本地开发在面板「更多」里改成 http://127.0.0.1:8000/api/v1。 */
export const DEFAULT_API_BASE_URL = "http://8.148.235.160/api/v1";

export interface StoredAuth {
  apiBaseUrl: string;
  token: string;
  tokenId: string;
  clientName: string;
}

export interface PublicAuth {
  connected: true;
  tokenId: string;
  apiBaseUrl: string;
  clientName: string;
}

export interface PageContextPayload {
  platform: "bilibili";
  platformVideoId: string;
  partKey: string;
  partNumber?: number;
  cid?: string;
  title: string;
  uploaderName?: string;
  originalUrl: string;
  pageVideoKey: string;
}

export interface SubtitleUploadPayload {
  sourceType: "uploaded_srt" | "uploaded_vtt" | "page_visible";
  trackHash: string;
  fileName: string;
  pipelineVersion: string;
  quality: unknown;
  segments: {
    segmentIndex: number;
    sourceBlockIndex: number;
    startSeconds: number;
    endSeconds: number;
    rawText: string;
    normalizedText: string;
  }[];
}

export interface ExtensionErrorPayload {
  code: string;
  message: string;
}

export type ExtensionRequest =
  | {
      type: "PAIR_EXTENSION";
      requestId: string;
      apiBaseUrl: string;
      code: string;
      clientName: string;
      extensionVersion: string;
    }
  | { type: "GET_AUTH_STATUS"; requestId: string }
  | { type: "DISCONNECT_EXTENSION"; requestId: string }
  | {
      type: "UPLOAD_SUBTITLE";
      requestId: string;
      context: PageContextPayload;
      track: SubtitleUploadPayload;
    }
  | {
      type: "START_ANALYSIS";
      requestId: string;
      videoId: string;
      idempotencyKey: string;
      trackId: string;
      clientPageKey: string;
    }
  | { type: "GET_JOB"; requestId: string; jobId: string }
  | { type: "GET_LEARNING"; requestId: string; videoId: string }
  | { type: "GET_VIDEO_STATE"; requestId: string; videoKey: string }
  | {
      type: "REPORT_PROGRESS";
      requestId: string;
      videoKey: string;
      positionSeconds: number;
      durationSeconds: number | null;
    }
  | { type: "GET_KNOWLEDGE_BASES"; requestId: string }
  | { type: "CREATE_KB"; requestId: string; name: string }
  | { type: "ADD_TO_KB"; requestId: string; kbId: string; videoId: string }
  | {
      type: "ASK_VIDEO_QA";
      requestId: string;
      videoId: string;
      question: string;
      threadId: string | null;
    }
  | {
      type: "IMPORT_FAVORITES";
      requestId: string;
      kbId: string;
      videos: VideoImportItem[];
    };

export interface ExtensionResponse {
  ok: boolean;
  data?: unknown;
  error?: ExtensionErrorPayload;
}

export class ExtensionApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed.endsWith("/api/v1") ? trimmed : `${trimmed}/api/v1`;
}

async function readApiError(response: Response): Promise<ExtensionApiError> {
  const body = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | null;
  return new ExtensionApiError(
    body?.error?.code ?? "HTTP_ERROR",
    body?.error?.message ?? `HTTP ${response.status}`,
    response.status,
  );
}

async function apiRequest<T>(
  baseUrl: string,
  path: string,
  init: RequestInit,
  token?: string,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-KnowFlow-Client", "extension/0.1.0");
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  if (!response.ok) {
    if (response.status === 401 && token) {
      const current = await loadAuth();
      if (current?.token === token) await clearAuth();
    }
    throw await readApiError(response);
  }
  const body = (await response.json()) as { data: T };
  return body.data;
}

export async function loadAuth(): Promise<StoredAuth | null> {
  const stored = await browser.storage.local.get(STORAGE_KEY);
  const value = stored[STORAGE_KEY] as StoredAuth | undefined;
  if (!value?.token || !value.apiBaseUrl) {
    return null;
  }
  return value;
}

export async function saveAuth(auth: StoredAuth): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: auth });
}

export async function clearAuth(): Promise<void> {
  await browser.storage.local.remove(STORAGE_KEY);
}

export function publicAuth(auth: StoredAuth | null): PublicAuth | { connected: false } {
  if (!auth) {
    return { connected: false };
  }
  return {
    connected: true,
    tokenId: auth.tokenId,
    apiBaseUrl: auth.apiBaseUrl,
    clientName: auth.clientName,
  };
}

export async function pairExtension(
  apiBaseUrl: string,
  code: string,
  clientName: string,
  extensionVersion: string,
): Promise<StoredAuth> {
  const baseUrl = normalizeBaseUrl(apiBaseUrl);
  const data = await apiRequest<{
    token: string;
    token_id: string;
    api_base_url: string;
  }>(baseUrl, "/extension/pair", {
    method: "POST",
    body: JSON.stringify({
      code: code.trim().toUpperCase(),
      client_name: clientName,
      extension_version: extensionVersion,
    }),
  });
  const auth: StoredAuth = {
    apiBaseUrl: normalizeBaseUrl(data.api_base_url || baseUrl),
    token: data.token,
    tokenId: data.token_id,
    clientName,
  };
  await saveAuth(auth);
  return auth;
}

export async function createVideo(
  auth: StoredAuth,
  context: PageContextPayload,
): Promise<{ videoId: string; isNew: boolean }> {
  const data = await apiRequest<{
    video: { video_id: string };
    is_new: boolean;
  }>(
    auth.apiBaseUrl,
    "/videos",
    {
      method: "POST",
      body: JSON.stringify({
        platform: "bilibili",
        platform_video_id: context.platformVideoId,
        part_key: context.partKey,
        part_number: context.partNumber ?? null,
        cid: context.cid ?? null,
        title: context.title,
        uploader_name: context.uploaderName ?? null,
        original_url: context.originalUrl,
      }),
    },
    auth.token,
  );
  return { videoId: data.video.video_id, isNew: data.is_new };
}

export async function uploadTranscript(
  auth: StoredAuth,
  videoId: string,
  track: SubtitleUploadPayload,
): Promise<{ trackId: string; segmentCount: number; isNew: boolean }> {
  const data = await apiRequest<{
    track: { track_id: string; segment_count: number };
    is_new: boolean;
  }>(
    auth.apiBaseUrl,
    `/videos/${videoId}/transcripts`,
    {
      method: "POST",
      body: JSON.stringify({
        source_type: track.sourceType,
        track_hash: track.trackHash,
        file_name: track.fileName,
        pipeline_version: track.pipelineVersion,
        quality: track.quality,
        segments: track.segments.map((segment) => ({
          segment_index: segment.segmentIndex,
          source_block_index: segment.sourceBlockIndex,
          start_seconds: segment.startSeconds,
          end_seconds: segment.endSeconds,
          raw_text: segment.rawText,
          normalized_text: segment.normalizedText,
        })),
      }),
    },
    auth.token,
  );
  return {
    trackId: data.track.track_id,
    segmentCount: data.track.segment_count,
    isNew: data.is_new,
  };
}

export function contextToPayload(context: VideoContext): PageContextPayload {
  return {
    platform: "bilibili",
    platformVideoId: context.platformVideoId,
    partKey: context.partKey,
    partNumber: context.partNumber,
    cid: context.cid,
    title: context.title,
    uploaderName: context.uploaderName,
    originalUrl: context.originalUrl,
    pageVideoKey: context.pageVideoKey,
  };
}

export function trackToPayload(track: SubtitleTrack, fileName: string): SubtitleUploadPayload {
  return {
    sourceType: track.sourceType,
    trackHash: track.trackHash,
    fileName,
    pipelineVersion: "local-v1",
    quality: track.quality,
    segments: track.segments.map((segment) => ({
      segmentIndex: segment.segmentIndex,
      sourceBlockIndex: segment.sourceBlockIndex,
      startSeconds: segment.startSeconds,
      endSeconds: segment.endSeconds,
      rawText: segment.rawText,
      normalizedText: segment.normalizedText,
    })),
  };
}

export interface StartAnalysisResult {
  jobId: string;
  analysisId: string | null;
  status: string;
  pollAfterMs: number;
}

export async function startAnalysis(
  auth: StoredAuth,
  videoId: string,
  idempotencyKey: string,
  trackId: string,
  clientPageKey: string,
): Promise<StartAnalysisResult> {
  const data = await apiRequest<{
    job_id: string;
    analysis_id: string | null;
    status: string;
    poll_after_ms: number;
  }>(
    auth.apiBaseUrl,
    `/videos/${videoId}/analyses`,
    { method: "POST", body: JSON.stringify({
      idempotency_key: idempotencyKey, subtitle_track_id: trackId, client_page_key: clientPageKey,
    }) },
    auth.token,
  );
  return {
    jobId: data.job_id,
    analysisId: data.analysis_id,
    status: data.status,
    pollAfterMs: data.poll_after_ms,
  };
}

export function createKnowledgeBase(auth: StoredAuth, name: string): Promise<KnowledgeBaseSummary> {
  return apiRequest(auth.apiBaseUrl, "/knowledge-bases", {
    method: "POST", body: JSON.stringify({ name }),
  }, auth.token);
}

export async function fetchJob(auth: StoredAuth, jobId: string): Promise<JobInfo> {
  return apiRequest<JobInfo>(auth.apiBaseUrl, `/jobs/${jobId}`, { method: "GET" }, auth.token);
}

export async function fetchLearning(
  auth: StoredAuth,
  videoId: string,
): Promise<LearningResult> {
  return apiRequest<LearningResult>(
    auth.apiBaseUrl,
    `/videos/${videoId}/learning`,
    { method: "GET" },
    auth.token,
  );
}

export interface SavedProgress {
  video_id: string;
  position_seconds: number;
  duration_seconds: number | null;
}

/** 播放器定期上报当前进度；只有已建档的视频才会被服务端接受。 */
export async function reportProgress(
  auth: StoredAuth,
  videoId: string,
  positionSeconds: number,
  durationSeconds: number | null,
): Promise<SavedProgress> {
  return apiRequest<SavedProgress>(
    auth.apiBaseUrl,
    `/videos/${videoId}/progress`,
    {
      method: "PUT",
      body: JSON.stringify({
        position_seconds: positionSeconds,
        duration_seconds: durationSeconds,
        source: "extension",
      }),
    },
    auth.token,
  );
}

export async function fetchKnowledgeBases(
  auth: StoredAuth,
): Promise<KnowledgeBaseSummary[]> {
  const data = await apiRequest<{ items: KnowledgeBaseSummary[] }>(
    auth.apiBaseUrl,
    "/knowledge-bases",
    { method: "GET" },
    auth.token,
  );
  return data.items;
}

/** 面板内问答：范围固定为当前视频，回答只引用该视频的字幕证据。 */
export async function askVideoQuestion(
  auth: StoredAuth,
  videoId: string,
  question: string,
  threadId: string | null,
): Promise<QaResponse> {
  const scope: QaScope = { type: "video", ids: [videoId] };
  return apiRequest<QaResponse>(
    auth.apiBaseUrl,
    "/qa",
    {
      method: "POST",
      body: JSON.stringify({
        scope,
        question,
        thread_id: threadId,
      }),
    },
    auth.token,
  );
}

export async function addVideoToKnowledgeBase(
  auth: StoredAuth,
  kbId: string,
  videoId: string,
): Promise<{ already_member: boolean; video_count: number }> {
  return apiRequest<{ already_member: boolean; video_count: number }>(
    auth.apiBaseUrl,
    `/knowledge-bases/${kbId}/videos`,
    { method: "POST", body: JSON.stringify({ video_id: videoId }) },
    auth.token,
  );
}

export async function importVideos(
  auth: StoredAuth,
  kbId: string,
  videos: VideoImportItem[],
): Promise<VideoImportResult> {
  return apiRequest<VideoImportResult>(
    auth.apiBaseUrl,
    "/videos/imports",
    {
      method: "POST",
      body: JSON.stringify({
        kb_id: kbId,
        videos: videos.map((video) => ({
          platform: video.platform,
          platform_video_id: video.platformVideoId,
          part_key: video.partKey,
          part_number: video.partNumber,
          title: video.title,
          uploader_name: video.uploaderName,
          original_url: video.originalUrl,
        })),
      }),
    },
    auth.token,
  );
}

export interface ExistingVideoState {
  videoId: string | null;
  analysisStatus: VideoListItem["analysis_status"] | "none";
  activeJobId: string | null;
  lastError: VideoListItem["last_error"];
  segmentCount: number;
  durationSeconds: number | null;
}

/** 按 video_key 查这个视频是否已经建档/解析过，面板重开时用它恢复结果。 */
export async function findVideoState(
  auth: StoredAuth,
  videoKey: string,
): Promise<ExistingVideoState> {
  const data = await apiRequest<{ items: VideoListItem[] }>(
    auth.apiBaseUrl,
    `/videos?limit=100&q=${encodeURIComponent(videoKey)}`,
    { method: "GET" },
    auth.token,
  );
  const match = data.items.find((item) => item.video_key === videoKey);
  if (!match) {
    return {
      videoId: null,
      analysisStatus: "none",
      activeJobId: null,
      lastError: null,
      segmentCount: 0,
      durationSeconds: null,
    };
  }
  return {
    videoId: match.id,
    analysisStatus: match.analysis_status,
    activeJobId: match.active_job?.id ?? null,
    lastError: match.last_error,
    segmentCount: match.segment_count,
    durationSeconds: match.duration_seconds,
  };
}
