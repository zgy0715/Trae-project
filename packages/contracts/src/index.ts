/**
 * 前后端与扩展共享的契约类型。
 *
 * 事实来源：服务端 OpenAPI 与本文档字段的一致性校验。
 * 当前包含视频身份、video_key 与扩展消息；不预造后续数据库/API 业务 DTO。
 */

export const CONTRACT_VERSION = "0.1.0";

/** 首版只承诺 B 站；其他平台必须实现并通过 Spike 后才可加入。 */
export type PlatformId = "bilibili";

export type PlayerState = "missing" | "loading" | "ready";

/**
 * 视频上下文。字段与 docs/04_系统架构与数据流.md 5.2 对齐。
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
 * CID 可靠时 part_key 使用 CID，否则使用规范化后的 p 参数（见 docs/04 5.1）。
 * 本函数不做平台校验，调用方必须先确认平台已支持。
 */
export function buildVideoKey(
  platform: PlatformId,
  platformVideoId: string,
  partKey: string,
): string {
  return `${platform}:${platformVideoId}:${partKey}`;
}

/** 与 docs/06_API接口约定.md 第 11 节一致的标准错误码（本阶段使用的子集）。 */
export type ErrorCode =
  | "AUTH_REQUIRED"
  | "TOKEN_REVOKED"
  | "PAIRING_CODE_INVALID"
  | "PLATFORM_NOT_SUPPORTED"
  | "VIDEO_IDENTITY_INCOMPLETE"
  | "VIDEO_CONTEXT_MISMATCH"
  | "SUBTITLE_NOT_FOUND"
  | "SUBTITLE_INVALID"
  | "JOB_NOT_RETRYABLE"
  | "RATE_LIMITED";

/** 扩展与 Background 之间的最小消息集合（docs/04 4.3）。 */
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
