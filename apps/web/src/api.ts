import type {
  AnalysisCreateResult,
  CardPatch,
  ContinueListResult,
  CrossKbLink,
  CrossKbStatus,
  GraphResult,
  JobInfo,
  KnowledgeBaseDetail,
  KnowledgeBaseInput,
  KnowledgeBaseListResult,
  KnowledgeBasePatchInput,
  KnowledgeBaseSummary,
  LearningCard,
  LearningResult,
  LearningVideo,
  QaResponse,
  QaScope,
  QaThreadDetail,
  QaThreadListResult,
  VideoListResult,
  VideoListItem,
  VideoProgress,
  WatchlistResult,
  WatchlistStatus,
} from "@knowflow/contracts";

export interface WebUser {
  id: string;
  username: string;
  created_at: string;
}

export interface ExtensionTokenInfo {
  token_id: string;
  client_name: string;
  extension_version: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface PairingCode {
  code: string;
  expires_at: string;
}

export interface HealthLlm {
  provider: string;
  model: string;
  configured: boolean;
}

export interface HealthData {
  status: string;
  service: string;
  version: string;
  phase: string;
  database: string;
  worker: { online: boolean; last_seen_at: string | null };
  llm: HealthLlm;
}

export interface HealthSnapshot {
  data: HealthData;
  requestId: string;
}

export interface SubtitleTrackInfo {
  track_id: string;
  video_id: string;
  source_type: string;
  track_hash: string;
  file_name: string;
  segment_count: number;
  quality: Record<string, unknown>;
  pipeline_version: string;
  created_at: string;
}

export interface SubtitleSegmentInfo {
  segment_id: string;
  track_id: string;
  segment_index: number;
  source_block_index: number;
  start_seconds: number;
  end_seconds: number;
  raw_text: string;
  normalized_text: string;
}

export interface CardEvidenceSnapshot {
  card: LearningCard;
  video: LearningVideo;
}

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const item = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : null;
}

function notifyUnauthorized(code: string | undefined): void {
  videoDetailCache.clear();
  if (code === "AUTH_REQUIRED" || code === "TOKEN_REVOKED") {
    window.dispatchEvent(new Event("knowflow:unauthorized"));
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T | undefined> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (method !== "GET" && method !== "HEAD") {
    const csrf = readCookie("knowflow_csrf");
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: "same-origin",
  });
  if (response.status === 204) {
    if (!response.ok) {
      throw new ApiRequestError("HTTP_ERROR", `HTTP ${response.status}`, response.status);
    }
    return undefined;
  }

  const body = (await response.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } }
    | null;
  if (!response.ok) {
    const code = body?.error?.code ?? "HTTP_ERROR";
    if (response.status === 401) {
      notifyUnauthorized(code);
    }
    throw new ApiRequestError(
      code,
      body?.error?.message ?? `HTTP ${response.status}`,
      response.status,
    );
  }
  return body?.data;
}

export async function requestData<T>(path: string, options: RequestInit = {}): Promise<T> {
  const data = await request<T>(path, options);
  if (data === undefined) {
    throw new ApiRequestError("EMPTY_RESPONSE", "服务端返回了空响应。", 200);
  }
  return data;
}

export function login(username: string, password: string) {
  videoDetailCache.clear();
  return request<{ user: WebUser; csrf_token: string }>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export interface RegistrationInfo {
  enabled: boolean;
  invite_required: boolean;
}

export function fetchRegistrationInfo() {
  return request<RegistrationInfo>("/api/v1/auth/registration");
}

export function register(username: string, password: string, inviteCode?: string) {
  videoDetailCache.clear();
  return request<{ user: WebUser; csrf_token: string }>("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
      ...(inviteCode ? { invite_code: inviteCode } : {}),
    }),
  });
}

export function fetchMe() {
  return request<{ user: WebUser; auth_kind: string }>("/api/v1/auth/me");
}

export function logout() {
  videoDetailCache.clear();
  return request<void>("/api/v1/auth/logout", { method: "POST" });
}

export async function fetchHealth(): Promise<HealthSnapshot> {
  const response = await fetch("/api/v1/health", { credentials: "same-origin" });
  const body = (await response.json().catch(() => null)) as
    | { data?: HealthData; request_id?: string }
    | null;
  if (!response.ok || !body?.data) {
    throw new ApiRequestError("HEALTH_UNAVAILABLE", `HTTP ${response.status}`, response.status);
  }
  return { data: body.data, requestId: body.request_id ?? "" };
}

export function listVideos(
  params: {
    limit?: number;
    offset?: number;
    q?: string;
    status?: string;
    filter?: string;
    sort?: string;
    kbId?: string;
  } = {},
  signal?: AbortSignal,
) {
  const search = new URLSearchParams();
  if (params.limit !== undefined) {
    search.set("limit", String(params.limit));
  }
  if (params.offset !== undefined) {
    search.set("offset", String(params.offset));
  }
  if (params.q) {
    search.set("q", params.q);
  }
  if (params.status) {
    search.set("status", params.status);
  }
  if (params.filter) search.set("filter", params.filter);
  if (params.sort) search.set("sort", params.sort);
  if (params.kbId) search.set("kb_id", params.kbId);
  const suffix = search.toString() ? `?${search.toString()}` : "";
  return requestData<VideoListResult>(`/api/v1/videos${suffix}`, { signal });
}

export interface LibraryOverview {
  videos: number; parsed: number; segments: number; kbs: number; threads: number; watchlist: number;
}

export function getLibraryOverview() {
  return requestData<LibraryOverview>("/api/v1/library/overview");
}

export interface VideoDetail {
  video_id: string;
  title: string;
  part_number: number | null;
  original_url: string;
  archived_at: string | null;
  state: VideoListItem;
}

export function getVideoState(videoId: string) {
  return requestData<VideoDetail>(`/api/v1/videos/${encodeURIComponent(videoId)}`).then((data) => data.state);
}

export function patchVideo(videoId: string, archived: boolean) {
  return requestData<VideoDetail & { archived_at: string | null }>(
    `/api/v1/videos/${encodeURIComponent(videoId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ archived }),
    },
  );
}

export function deleteVideo(videoId: string) {
  return requestData<void>(`/api/v1/videos/${encodeURIComponent(videoId)}`, {
    method: "DELETE",
  });
}

const videoDetailCache = new Map<string, Promise<VideoDetail>>();

/** 引用里没有原视频链接，需要时按 id 取一次并缓存。 */
export function getVideo(videoId: string): Promise<VideoDetail> {
  const cached = videoDetailCache.get(videoId);
  if (cached) {
    return cached;
  }
  const pending = requestData<VideoDetail>(
    `/api/v1/videos/${encodeURIComponent(videoId)}`,
  );
  videoDetailCache.set(videoId, pending);
  pending.catch(() => videoDetailCache.delete(videoId));
  return pending;
}

export function listContinue(limit = 5) {
  return requestData<ContinueListResult>(`/api/v1/continue?limit=${limit}`);
}

/** 没有上报过进度时返回 null。 */
export function getVideoProgress(videoId: string) {
  return requestData<VideoProgress | null>(
    `/api/v1/videos/${encodeURIComponent(videoId)}/progress`,
  );
}

export function getWatchlist() {
  return requestData<WatchlistResult>("/api/v1/watchlist");
}

export function addToWatchlist(videoId: string) {
  return requestData<WatchlistStatus>(
    `/api/v1/videos/${encodeURIComponent(videoId)}/watchlist`,
    { method: "PUT" },
  );
}

export function removeFromWatchlist(videoId: string) {
  return requestData<{ video_id: string; watching: boolean; removed: boolean }>(
    `/api/v1/videos/${encodeURIComponent(videoId)}/watchlist`,
    { method: "DELETE" },
  );
}

export function listTranscripts(videoId: string) {
  return requestData<SubtitleTrackInfo[]>(
    `/api/v1/videos/${encodeURIComponent(videoId)}/transcripts`,
  );
}

export function listSegments(trackId: string) {
  return requestData<SubtitleSegmentInfo[]>(
    `/api/v1/transcripts/${encodeURIComponent(trackId)}/segments`,
  );
}

export function getLearning(videoId: string) {
  return requestData<LearningResult>(
    `/api/v1/videos/${encodeURIComponent(videoId)}/learning`,
  );
}

export function createAnalysis(videoId: string, idempotencyKey: string) {
  return requestData<AnalysisCreateResult>(
    `/api/v1/videos/${encodeURIComponent(videoId)}/analyses`,
    {
      method: "POST",
      body: JSON.stringify({ idempotency_key: idempotencyKey }),
    },
  );
}

export function getJob(jobId: string) {
  return requestData<JobInfo>(`/api/v1/jobs/${encodeURIComponent(jobId)}`);
}

export function retryJob(jobId: string) {
  return requestData<JobInfo>(`/api/v1/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
  });
}

export function patchCard(cardId: string, patch: CardPatch) {
  return requestData<LearningCard>(
    `/api/v1/cards/${encodeURIComponent(cardId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
}

export function getCardEvidence(cardId: string) {
  return requestData<CardEvidenceSnapshot>(
    `/api/v1/cards/${encodeURIComponent(cardId)}/evidence`,
  );
}

export interface HiddenCardItem {
  card_id: string;
  video_id: string;
  title: string;
  video_title: string;
  hidden_at: string;
}

export function listHiddenCards(offset = 0) {
  return requestData<{ items: HiddenCardItem[]; total: number; limit: number; offset: number }>(
    `/api/v1/cards/hidden?limit=20&offset=${offset}`,
  );
}

export function listCards(params: { limit?: number; offset?: number; q?: string; starred?: boolean; videoId?: string; kind?: string }, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: String(params.limit ?? 30), offset: String(params.offset ?? 0) });
  if (params.q) query.set("q", params.q);
  if (params.starred) query.set("starred", "true");
  if (params.videoId) query.set("video_id", params.videoId);
  if (params.kind) query.set("kind", params.kind);
  return requestData<{
    items: { card: LearningCard; video: LearningVideo }[];
    total: number;
    limit: number;
    offset: number;
    facets: { video_id: string; title: string; part_number: number | null; count: number }[];
  }>(`/api/v1/cards?${query}`, { signal });
}

export interface LinkImportRow {
  index: number;
  input: string;
  status: "ready" | "duplicate" | "invalid" | "created" | "existing";
  message: string;
  bvid?: string;
  part_number?: number;
  original_url?: string;
  video_id?: string;
  title?: string;
}

export interface LinkImportResult {
  items: LinkImportRow[];
  created_count?: number;
  added_count?: number;
}

export function importVideoLinks(text: string, kbId: string | null, preview = false) {
  return requestData<LinkImportResult>(`/api/v1/videos/link-imports${preview ? "/preview" : ""}`, {
    method: "POST", body: JSON.stringify({ text, kb_id: kbId }),
  });
}

export function listKnowledgeBases(
  videoId?: string,
  status: "active" | "archived" | "all" = "active",
) {
  const search = new URLSearchParams();
  if (videoId) {
    search.set("video_id", videoId);
  }
  search.set("status", status);
  return requestData<KnowledgeBaseListResult>(
    `/api/v1/knowledge-bases?${search.toString()}`,
  );
}

export function createKnowledgeBase(input: KnowledgeBaseInput) {
  return requestData<KnowledgeBaseSummary>("/api/v1/knowledge-bases", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getKnowledgeBase(kbId: string) {
  return requestData<KnowledgeBaseDetail>(
    `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`,
  );
}

export function updateKnowledgeBase(kbId: string, input: KnowledgeBasePatchInput) {
  return requestData<KnowledgeBaseSummary>(
    `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export function deleteKnowledgeBase(kbId: string) {
  return requestData<{ detached_video_count: number }>(
    `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`,
    { method: "DELETE" },
  );
}

export function addVideoToKnowledgeBase(kbId: string, videoId: string) {
  return requestData<{
    kb_id: string;
    video_id: string;
    already_member: boolean;
    video_count: number;
  }>(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/videos`, {
    method: "POST",
    body: JSON.stringify({ video_id: videoId }),
  });
}

export function removeVideoFromKnowledgeBase(kbId: string, videoId: string) {
  return requestData<{ kb_id: string; video_id: string; removed: boolean }>(
    `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/videos/${encodeURIComponent(videoId)}`,
    { method: "DELETE" },
  );
}

export function askQuestion(
  scope: QaScope,
  question: string,
  threadId?: string | null,
) {
  return requestData<QaResponse>("/api/v1/qa", {
    method: "POST",
    body: JSON.stringify({
      scope,
      question,
      thread_id: threadId ?? null,
    }),
  });
}

export function listQaThreads(params: { limit?: number; offset?: number } = {}) {
  const search = new URLSearchParams();
  if (params.limit !== undefined) {
    search.set("limit", String(params.limit));
  }
  if (params.offset !== undefined) {
    search.set("offset", String(params.offset));
  }
  const suffix = search.toString() ? `?${search.toString()}` : "";
  return requestData<QaThreadListResult>(`/api/v1/qa/threads${suffix}`);
}

export function getQaThread(threadId: string) {
  return requestData<QaThreadDetail>(
    `/api/v1/qa/threads/${encodeURIComponent(threadId)}`,
  );
}

export function renameQaThread(threadId: string, title: string) {
  return requestData<QaThreadDetail>(
    `/api/v1/qa/threads/${encodeURIComponent(threadId)}`,
    { method: "PATCH", body: JSON.stringify({ title }) },
  );
}

export function deleteQaThread(threadId: string) {
  return requestData<void>(`/api/v1/qa/threads/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
  });
}

export function getKnowledgeGraph(
  kbId: string,
  params: { types?: string; q?: string; limit?: number } = {},
) {
  const search = new URLSearchParams();
  if (params.types) {
    search.set("types", params.types);
  }
  if (params.q) {
    search.set("q", params.q);
  }
  if (params.limit !== undefined) {
    search.set("limit", String(params.limit));
  }
  const suffix = search.toString() ? `?${search.toString()}` : "";
  return requestData<GraphResult>(
    `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/graph${suffix}`,
  );
}

/** 两库合并图谱：已接受的跨库候选以 CROSS_KB 边出现。 */
export function getCrossKbGraph(
  kbAId: string,
  kbBId: string,
  params: { types?: string; q?: string; limit?: number } = {},
) {
  const search = new URLSearchParams({ kb_a_id: kbAId, kb_b_id: kbBId });
  if (params.types) {
    search.set("types", params.types);
  }
  if (params.q) {
    search.set("q", params.q);
  }
  if (params.limit !== undefined) {
    search.set("limit", String(params.limit));
  }
  return requestData<GraphResult>(`/api/v1/cross-kb/graph?${search.toString()}`);
}

export function createPairingCode() {
  return requestData<PairingCode>("/api/v1/extension/pairing-codes", {
    method: "POST",
  });
}

export function listExtensionTokens() {
  return requestData<ExtensionTokenInfo[]>("/api/v1/extension/tokens");
}

export function revokeExtensionToken(tokenId: string) {
  return request<void>(`/api/v1/extension/tokens/${encodeURIComponent(tokenId)}`, {
    method: "DELETE",
  });
}

async function requestBlob(path: string): Promise<Blob> {
  const response = await fetch(path, { credentials: "same-origin" });
  if (!response.ok) {
    let code = "HTTP_ERROR";
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as {
        error?: { code?: string; message?: string };
      };
      code = body?.error?.code ?? code;
      message = body?.error?.message ?? message;
      if (response.status === 401) {
        notifyUnauthorized(code);
      }
    } catch {
      // 非 JSON 错误体，保留默认信息。
    }
    throw new ApiRequestError(code, message, response.status);
  }
  return response.blob();
}

export function exportKnowledgeBaseMarkdown(kbId: string) {
  return requestBlob(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/export/markdown`);
}

export function createCrossKbCandidates(kbAId: string, kbBId: string) {
  return requestData<{ items: CrossKbLink[]; candidate_count: number }>(
    "/api/v1/cross-kb/candidates",
    {
      method: "POST",
      body: JSON.stringify({ kb_a_id: kbAId, kb_b_id: kbBId }),
    },
  );
}

export function listCrossKbLinks(
  kbAId: string,
  kbBId: string,
  status?: CrossKbStatus,
) {
  const params = new URLSearchParams({ kb_a_id: kbAId, kb_b_id: kbBId });
  if (status) {
    params.set("status", status);
  }
  return requestData<{ items: CrossKbLink[] }>(
    `/api/v1/cross-kb/links?${params.toString()}`,
  );
}

export function reviewCrossKbLink(
  linkId: string,
  status: CrossKbStatus,
  reviewNote?: string,
) {
  return requestData<CrossKbLink>(
    `/api/v1/cross-kb/links/${encodeURIComponent(linkId)}/review`,
    {
      method: "POST",
      body: JSON.stringify({
        status,
        review_note: reviewNote ?? null,
      }),
    },
  );
}

export function exportKnowledgeBaseJson(kbId: string) {
  return requestBlob(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}/export/json`);
}

export interface SearchHit {
  segment_id: string;
  video_id: string;
  video_title: string;
  part_number: number | null;
  start_seconds: number;
  end_seconds: number;
  text: string;
}

export interface SearchResult {
  items: SearchHit[];
  total: number;
  query: string;
  limit: number;
}

export function searchTranscripts(query: string, limit = 30, offset = 0, signal?: AbortSignal) {
  const params = new URLSearchParams({ q: query, limit: String(limit), offset: String(offset) });
  return requestData<SearchResult>(`/api/v1/search?${params.toString()}`, { signal });
}
