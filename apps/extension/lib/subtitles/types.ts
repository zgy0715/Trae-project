export type SubtitleSourceType = "uploaded_srt" | "uploaded_vtt" | "page_visible";

export type SubtitleQualityStatus = "usable" | "warning" | "unusable";

export type SubtitleIssueCode =
  | "NO_TIMESTAMP"
  | "INVALID_TIMESTAMP"
  | "END_BEFORE_START"
  | "ZERO_DURATION"
  | "EMPTY_TEXT"
  | "OVERLAP"
  | "DUPLICATE_TEXT"
  | "SHORT_CUE"
  | "UNINFORMATIVE_TEXT";

export interface SubtitleIssue {
  code: SubtitleIssueCode;
  message: string;
  sourceBlockIndex: number;
  segmentIndex?: number;
}

/** 本地草稿片段；segmentId 是 local: 命名空间，不是数据库 UUID。 */
export interface SubtitleSegment {
  segmentId: string;
  segmentIndex: number;
  sourceBlockIndex: number;
  startSeconds: number;
  endSeconds: number;
  rawText: string;
  normalizedText: string;
}

export interface SubtitleQualityReport {
  status: SubtitleQualityStatus;
  sourceType: SubtitleSourceType;
  trackHash: string;
  totalBlocks: number;
  syntacticallyValidCueCount: number;
  validSegmentCount: number;
  isolatedInvalidCount: number;
  uninformativeCueCount: number;
  duplicateAdjacentCount: number;
  overlapCount: number;
  shortCueCount: number;
  informativeCharCount: number;
  informativeCueRatio: number;
  earliestStartSeconds: number | null;
  latestEndSeconds: number | null;
  issues: SubtitleIssue[];
}

export interface SubtitleTrack {
  sourceType: SubtitleSourceType;
  trackHash: string;
  segments: SubtitleSegment[];
  quality: SubtitleQualityReport;
}

export type SubtitleParseErrorCode =
  | "SUBTITLE_FILE_TOO_LARGE"
  | "SUBTITLE_TOO_MANY_BLOCKS"
  | "SUBTITLE_DECODE_FAILED"
  | "SUBTITLE_READ_FAILED"
  | "SUBTITLE_FORMAT_MISMATCH"
  | "SUBTITLE_FORMAT_UNSUPPORTED"
  | "VIDEO_CONTEXT_MISMATCH";

export interface SubtitleParseError {
  code: SubtitleParseErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export type SubtitleParseResult =
  | { ok: true; track: SubtitleTrack }
  | { ok: false; error: SubtitleParseError };

/** 浏览器 File 的结构子集，测试可用普通对象替代。 */
export interface SubtitleFileLike {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}
