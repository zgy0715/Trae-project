/**
 * 前后端与扩展共享的契约类型。
 *
 * 事实来源：服务端 OpenAPI 与本文档字段的一致性校验。
 * 当前包含视频身份、video_key 与扩展消息；不预造后续数据库/API 业务 DTO。
 */

export const CONTRACT_VERSION = "0.2.0";

/** 首版只承诺 B 站；其他平台必须实现并通过 Spike 后才可加入。 */
export type PlatformId = "bilibili";

export type PlayerState = "missing" | "loading" | "ready";

/**
 * 视频上下文。字段与后端 VideoContext 对齐。
 * 标题不是主键，pageVideoKey 才是同一分 P 的稳定身份。
 */
export interface VideoContext {
  platform: PlatformId;
  platformVideoId: string;
  partKey: string;
  cid?: string;
  partNumber?: number;
  title: string;
  uploaderName?: string;
  originalUrl: string;
  pageVideoKey: string;
  playerState: PlayerState;
}

/** 身份解析结果：只有 ready 才允许提交分析。 */
export type VideoIdentityStatus = "ready" | "unsupported" | "identity_incomplete";

/** 未识别视频身份时提交分析的阻止原因。 */
export type AnalysisSubmitBlockReason =
  | "platform_unsupported"
  | "identity_incomplete"
  | "title_pending"
  | "context_not_ready";

export type AnalysisSubmitGuard =
  | { allowed: true }
  | { allowed: false; reason: AnalysisSubmitBlockReason; message: string };

/**
 * 生成稳定 video_key。
 *
 * 格式：`{platform}:{platform_video_id}:{part_key}`
 * 例：`bilibili:BV1xx411c7XX:2`
 *
 * CID 可靠时 part_key 使用 CID，否则使用规范化后的 p 参数。
 * 本函数不做平台校验，调用方必须先确认平台已支持。
 */
export function buildVideoKey(
  platform: PlatformId,
  platformVideoId: string,
  partKey: string,
): string {
  return `${platform}:${platformVideoId}:${partKey}`;
}

/** 与后端错误码一致的标准错误码（本阶段使用的子集）。 */
export type ErrorCode =
  | "AUTH_REQUIRED"
  | "TOKEN_REVOKED"
  | "PAIRING_CODE_INVALID"
  | "PLATFORM_NOT_SUPPORTED"
  | "VIDEO_IDENTITY_INCOMPLETE"
  | "VIDEO_CONTEXT_MISMATCH"
  | "SUBTITLE_NOT_FOUND"
  | "SUBTITLE_INVALID"
  | "TRANSCRIPT_TOO_LONG"
  | "JOB_NOT_RETRYABLE"
  | "IDEMPOTENCY_CONFLICT"
  | "INVALID_CARD_PATCH"
  | "LLM_NOT_CONFIGURED"
  | "LLM_TIMEOUT"
  | "LLM_HTTP_ERROR"
  | "JSON_INVALID"
  | "EVIDENCE_INVALID"
  | "RATE_LIMITED";

/** 任务对外状态：数据库 running 统一映射为 processing。 */
export type JobStatus =
  | "queued"
  | "processing"
  | "succeeded"
  | "failed"
  | "canceled";

export type JobStage =
  | "loading_transcript"
  | "quick"
  | "detailed"
  | "cards"
  | "validating";

/** 视频列表中的分析状态。 */
export type AnalysisStatus =
  | "none"
  | "queued"
  | "processing"
  | "succeeded"
  | "failed";

export interface EvidenceSegment {
  segment_id: string;
  start_seconds: number;
  end_seconds: number;
  text: string;
}

/** 快速总结：列表与详情首屏使用。 */
export interface QuickSummary {
  headline: string;
  bullets: string[];
  key_terms: string[];
}

export interface Chapter {
  index: number;
  title: string;
  summary: string;
  start_seconds: number;
  end_seconds: number;
  evidence: EvidenceSegment[];
}

/** 详细总结：300–500 字总览 + 3–10 个章节。 */
export interface DetailedSummary {
  overview: string;
  chapters: Chapter[];
}

export type CardType =
  | "fact"
  | "concept"
  | "method"
  | "pitfall"
  | "highlight"
  | "quote"
  | "opinion"
  | "context";
export type CardStatus = "suggested" | "published" | "hidden";

export interface LearningCard {
  id: string;
  type: CardType;
  title: string;
  explanation: string;
  key_points: string[];
  status: CardStatus;
  starred: boolean;
  user_title: string | null;
  user_explanation: string | null;
  user_note: string | null;
  previous_analysis?: boolean;
  evidence: EvidenceSegment[];
}

export type ContentKind = "course" | "game" | "food" | "interview" | "other";

export interface LearningVideo {
  id: string;
  title: string;
  video_key: string;
  part_number: number | null;
  original_url: string;
  /** 标题级粗分，用于卡片文案与筛选；不是视频事实。 */
  content_kind?: ContentKind;
}

export interface LearningAnalysis {
  id: string;
  pipeline_version: string;
  model: string;
  status: "published";
  created_at: string;
  published_at: string | null;
}

/** GET /videos/{video_id}/learning */
export interface LearningResult {
  video: LearningVideo;
  analysis: LearningAnalysis | null;
  quick_summary: QuickSummary | null;
  detailed_summary: DetailedSummary;
  cards: LearningCard[];
  /** 之前分析中用户收藏、改写或写过笔记的卡片，证据仍指向原字幕。 */
  saved_cards?: LearningCard[];
  warnings: string[];
}

export interface JobError {
  code: string;
  message: string;
}

/** 排队过久的可执行诊断；正常领取速度下为 null。 */
export interface QueueDiagnosis {
  waiting_seconds: number;
  worker_online: boolean;
  message: string;
}

/** GET /jobs/{job_id} */
export interface JobInfo {
  id: string;
  job_type: string;
  status: JobStatus;
  stage: JobStage | null;
  progress: number | null;
  attempts: number;
  max_attempts: number;
  error: JobError | null;
  queue_diagnosis: QueueDiagnosis | null;
  result: { analysis_id: string } | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface ActiveJob {
  id: string;
  status: "queued" | "processing";
  stage: JobStage | null;
  progress: number | null;
  queue_diagnosis: QueueDiagnosis | null;
}

/** GET /videos 列表项：只带快速总结，不带章节与卡片正文。 */
export interface VideoListItem {
  id: string;
  title: string;
  video_key: string;
  part_number: number | null;
  duration_seconds: number | null;
  segment_count: number;
  subtitle_status: "ready" | "missing";
  analysis_status: AnalysisStatus;
  active_job: ActiveJob | null;
  quick_summary: QuickSummary | null;
  /** 历史失败任务数；成功后仍保留，供任务页提示“曾有失败”。 */
  failed_job_count: number;
  /** 最近一次解析失败时的错误码与原因，成功/未解析为 null。 */
  last_error: JobError | null;
  /** 归档只从视频库默认列表隐藏，不删字幕、分析、卡片或知识库归属。 */
  archived_at?: string | null;
  /** 当前分页视频所属的知识库名称（仅列表接口附带）。 */
  kb_names?: string[];
  updated_at: string;
}

export interface VideoListResult {
  items: VideoListItem[];
  total: number;
  limit: number;
  offset: number;
  counts?: Record<string, number>;
}

/** GET /videos/{video_id}/progress：用户看到哪了。 */
export interface VideoProgress {
  video_id: string;
  position_seconds: number;
  duration_seconds: number | null;
  source: "extension" | "web" | string;
  updated_at: string;
}

/** 继续看列表里“上次听到哪一章”。 */
export interface ContinueChapter {
  index: number | null;
  title: string;
  start_seconds: number;
}

/** GET /continue */
export interface ContinueItem {
  video_id: string;
  title: string;
  part_number: number | null;
  original_url: string;
  resume_url: string;
  position_seconds: number;
  duration_seconds: number | null;
  percent: number | null;
  chapter: ContinueChapter | null;
  updated_at: string;
}

export interface ContinueListResult {
  items: ContinueItem[];
  total: number;
}

/** 待看清单：想稍后看的视频。 */
export interface WatchlistItem extends VideoListItem {
  added_at: string;
}

export interface WatchlistResult {
  items: WatchlistItem[];
  total: number;
}

export interface WatchlistStatus {
  video_id: string;
  watching: boolean;
  added_at: string | null;
}

/** POST /videos/{video_id}/analyses 响应 */
export interface AnalysisCreateResult {
  job_id: string;
  analysis_id: string | null;
  status: JobStatus;
  poll_after_ms: number;
}

/** PATCH /cards/{card_id}：只允许用户字段。 */
export interface CardPatch {
  user_title?: string | null;
  user_explanation?: string | null;
  user_note?: string | null;
  starred?: boolean;
  status?: CardStatus;
}

/** 知识库列表项。 */
export interface KnowledgeBaseSummary {
  id: string;
  name: string;
  description: string | null;
  video_count: number;
  card_count: number;
  /** 归档时间；null 表示在使用中。归档只隐藏，不删除任何内容。 */
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeBaseListResult {
  items: KnowledgeBaseSummary[];
}

export interface KnowledgeBaseInput {
  name: string;
  description?: string | null;
}

export interface KnowledgeBasePatchInput {
  name?: string;
  description?: string | null;
  /** true 归档，false 恢复。 */
  archived?: boolean;
}

export interface ConceptSummary {
  name: string;
  card_count: number;
  video_count: number;
}

export interface KnowledgeBaseVideo extends VideoListItem {
  added_at: string;
}

export interface KnowledgeBaseDetail extends KnowledgeBaseSummary {
  videos: KnowledgeBaseVideo[];
  concepts: ConceptSummary[];
}

/** 问答引用：视频、分 P、时间与原字幕均可回跳。 */
export interface QaCitation {
  index: number;
  segment_id: string;
  video_id: string;
  /** 首个所属知识库，兼容旧字段。 */
  kb_id: string | null;
  /** 该视频在本次范围内所属的全部知识库（共享视频会有多个）。 */
  kb_ids: string[];
  video_title: string;
  part_key: string;
  start_seconds: number;
  end_seconds: number;
  text: string;
}

export interface QaScope {
  type: "video" | "kb" | "kb_pair";
  ids: string[];
}

export interface QaResponse {
  thread_id: string;
  answer: string;
  citations: QaCitation[];
  evidence_count: number;
  refused: boolean;
  suggested_topics: string[];
}

/** 对话历史：一个问答会话的范围与最后一条消息。 */
export type QaThreadScopeType = "video" | "kb" | "kb_pair";

export interface QaThreadScope {
  type: QaThreadScopeType;
  ids: string[];
  /** 读取时按当前库/视频解析；范围已被删除时为“范围已不可用”。 */
  label: string;
}

export interface QaThreadSummary {
  id: string;
  title: string;
  scope: QaThreadScope;
  message_count: number;
  last_message_at: string;
  created_at: string;
}

export interface QaThreadMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: QaCitation[];
  model: string | null;
  created_at: string;
}

/** GET /qa/threads/{thread_id} */
export interface QaThreadDetail {
  thread: QaThreadSummary;
  messages: QaThreadMessage[];
}

export interface QaThreadListResult {
  items: QaThreadSummary[];
  total: number;
  limit: number;
  offset: number;
}

export type GraphNodeType = "video" | "concept" | "card";
export type GraphOrigin = "deterministic" | "proposed";

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  label: string;
  video_id?: string;
  card_id?: string;
  concept_key?: string;
  card_count?: number;
  video_count?: number;
  evidence_count: number;
  evidence_card_ids: string[];
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  /** CROSS_KB 只出现在两库合并图谱里，由已接受的跨库候选产生。 */
  type: "MENTIONS" | "EVIDENCED_BY" | "RELATED_TO" | "SHARED_CONCEPT" | "CROSS_KB";
  origin: GraphOrigin;
  status: string;
  evidence_card_ids: string[];
}

export interface GraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
  total_nodes: number;
  limit: number;
}

/** 跨库候选：连接两个知识库里的同名概念，接受只连接、不合并。 */
export type CrossKbStatus = "pending" | "accepted" | "rejected" | "later";

export interface CrossKbEvidence {
  segment_id: string;
  card_id: string | null;
  video_id: string | null;
  video_title: string;
  part_key: string;
  original_url: string;
  start_seconds: number;
  end_seconds: number;
  text: string;
}

export interface CrossKbSide {
  kb_id: string;
  kb_name: string;
  concept_key: string;
  concept_name: string;
  evidence: CrossKbEvidence[];
}

export interface CrossKbLink {
  id: string;
  status: CrossKbStatus;
  match_method: string;
  reason: string;
  score: number;
  review_note: string | null;
  created_at: string | null;
  reviewed_at: string | null;
  left: CrossKbSide;
  right: CrossKbSide;
}

/** 收藏夹批量导入：只提交视频元数据，不抓字幕。 */
export interface VideoImportItem {
  platform: "bilibili";
  platformVideoId: string;
  partKey: string;
  partNumber: number | null;
  title: string;
  uploaderName: string | null;
  originalUrl: string;
}

export interface VideoImportResultRow {
  video_id: string;
  video_key: string;
  title: string;
  is_new: boolean;
  added_to_kb: boolean;
}

/** POST /videos/imports */
export interface VideoImportResult {
  items: VideoImportResultRow[];
  requested: number;
  created_count: number;
  added_count: number;
}

/** 扩展与 Background 之间的最小消息集合。 */
export interface GetPageContextMessage {
  type: "GET_PAGE_CONTEXT";
  requestId: string;
}

export interface GetExtensionInfoMessage {
  type: "GET_EXTENSION_INFO";
  requestId: string;
}

export type ExtensionRequestMessage = GetPageContextMessage | GetExtensionInfoMessage;

export interface ExtensionInfo {
  version: string;
  phase: string;
}
