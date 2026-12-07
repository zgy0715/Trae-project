import {
  MAX_SUBTITLE_BLOCKS,
  SUBTITLE_QUALITY_LIMITS,
} from "./constants";
import { computeTrackHash } from "./hash";
import {
  countInformativeChars,
  normalizeSrtText,
  normalizeVttText,
} from "./normalize";
import type {
  SubtitleIssue,
  SubtitleIssueCode,
  SubtitleQualityReport,
  SubtitleQualityStatus,
  SubtitleSegment,
  SubtitleSourceType,
  SubtitleTrack,
  SubtitleParseResult,
} from "./types";

interface ParsedCue {
  sourceBlockIndex: number;
  startSeconds: number;
  endSeconds: number;
  rawText: string;
  normalizedText: string;
}

type CueParseResult =
  | { kind: "cue"; cue: ParsedCue }
  | { kind: "skip" }
  | { kind: "invalid"; code: SubtitleIssueCode; message: string };

const SRT_TIME_PATTERN = /^(\d{1,3}):(\d{1,2}):(\d{1,2})[,.](\d{1,3})$/;
const VTT_TIME_PATTERN = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})\.(\d{1,3})$/;

function padMilliseconds(raw: string): number {
  return Number(raw.padEnd(3, "0"));
}

function parseSrtTimestamp(raw: string): number | null {
  const match = SRT_TIME_PATTERN.exec(raw);
  if (!match) {
    return null;
  }
  const [, hoursText, minutesText, secondsText, millisText] = match;
  const minutes = Number(minutesText);
  const seconds = Number(secondsText);
  if (minutes > 59 || seconds > 59 || !hoursText || !millisText) {
    return null;
  }
  return (
    Number(hoursText) * 3600 +
    minutes * 60 +
    seconds +
    padMilliseconds(millisText) / 1000
  );
}

function parseVttTimestamp(raw: string): number | null {
  const match = VTT_TIME_PATTERN.exec(raw);
  if (!match) {
    return null;
  }
  const [, hoursText, minutesText, secondsText, millisText] = match;
  const minutes = Number(minutesText);
  const seconds = Number(secondsText);
  if (minutes > 59 || seconds > 59 || !minutesText || !secondsText || !millisText) {
    return null;
  }
  return (
    Number(hoursText ?? 0) * 3600 +
    minutes * 60 +
    seconds +
    padMilliseconds(millisText) / 1000
  );
}

function parseTimeToken(raw: string, sourceType: SubtitleSourceType): number | null {
  const token = raw.trim();
  if (!token) {
    return null;
  }
  return sourceType === "uploaded_srt"
    ? parseSrtTimestamp(token)
    : parseVttTimestamp(token);
}

interface TimeRange {
  startSeconds: number;
  endSeconds: number;
}

function parseTimeRangeLine(
  line: string,
  sourceType: SubtitleSourceType,
): TimeRange | null {
  const arrowIndex = line.indexOf("-->");
  if (arrowIndex < 0) {
    return null;
  }
  const startToken = line.slice(0, arrowIndex).trim();
  const rightSide = line.slice(arrowIndex + 3).trim();
  const endToken = rightSide.split(/\s+/)[0] ?? "";
  const startSeconds = parseTimeToken(startToken, sourceType);
  const endSeconds = parseTimeToken(endToken, sourceType);
  if (startSeconds === null || endSeconds === null) {
    return null;
  }
  return { startSeconds, endSeconds };
}

function validateTimeRange(
  range: TimeRange,
): { ok: true } | { ok: false; code: SubtitleIssueCode; message: string } {
  if (range.startSeconds < 0 || range.endSeconds < 0) {
    return { ok: false, code: "INVALID_TIMESTAMP", message: "时间不能为负数。" };
  }
  if (range.endSeconds < range.startSeconds) {
    return {
      ok: false,
      code: "END_BEFORE_START",
      message: "结束时间早于开始时间，已隔离该片段。",
    };
  }
  if (range.endSeconds === range.startSeconds) {
    return {
      ok: false,
      code: "ZERO_DURATION",
      message: "零时长片段无法作为证据，已隔离。",
    };
  }
  return { ok: true };
}

function findTimestampLineIndex(lines: string[]): number {
  if (lines[0]?.includes("-->")) {
    return 0;
  }
  if (lines[1]?.includes("-->")) {
    return 1;
  }
  return -1;
}

function findSrtTimestampLineIndex(lines: string[]): number {
  if (lines[0]?.includes("-->")) {
    return 0;
  }
  const firstLine = lines[0]?.trim() ?? "";
  if (/^\d+$/.test(firstLine) && lines[1]?.includes("-->")) {
    return 1;
  }
  return -1;
}

function parseSrtCue(block: string, sourceBlockIndex: number): CueParseResult {
  const lines = block.split("\n").map((line) => line.trimEnd());
  const timestampIndex = findSrtTimestampLineIndex(lines);
  if (timestampIndex < 0) {
    return {
      kind: "invalid",
      code: "NO_TIMESTAMP",
      message: "未找到 SRT 时间行，已隔离该块。",
    };
  }

  const range = parseTimeRangeLine(lines[timestampIndex] ?? "", "uploaded_srt");
  if (!range) {
    return {
      kind: "invalid",
      code: "INVALID_TIMESTAMP",
      message: "SRT 时间格式无法解析，已隔离该块。",
    };
  }

  const validation = validateTimeRange(range);
  if (!validation.ok) {
    return { kind: "invalid", code: validation.code, message: validation.message };
  }

  const rawText = lines.slice(timestampIndex + 1).join("\n").trim();
  return {
    kind: "cue",
    cue: {
      sourceBlockIndex,
      startSeconds: range.startSeconds,
      endSeconds: range.endSeconds,
      rawText,
      normalizedText: normalizeSrtText(rawText),
    },
  };
}

function parseVttCue(block: string, sourceBlockIndex: number): CueParseResult {
  const firstLine = block.split("\n")[0]?.trim() ?? "";
  if (/^WEBVTT(?:\s|$)/.test(firstLine)) {
    return { kind: "skip" };
  }
  if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(firstLine)) {
    return { kind: "skip" };
  }

  const lines = block.split("\n").map((line) => line.trimEnd());
  const timestampIndex = findTimestampLineIndex(lines);
  if (timestampIndex < 0) {
    return {
      kind: "invalid",
      code: "NO_TIMESTAMP",
      message: "未找到 VTT cue 时间行，已隔离该块。",
    };
  }

  const range = parseTimeRangeLine(lines[timestampIndex] ?? "", "uploaded_vtt");
  if (!range) {
    return {
      kind: "invalid",
      code: "INVALID_TIMESTAMP",
      message: "VTT cue 时间格式无法解析，已隔离该块。",
    };
  }

  const validation = validateTimeRange(range);
  if (!validation.ok) {
    return { kind: "invalid", code: validation.code, message: validation.message };
  }

  const rawText = lines.slice(timestampIndex + 1).join("\n").trim();
  return {
    kind: "cue",
    cue: {
      sourceBlockIndex,
      startSeconds: range.startSeconds,
      endSeconds: range.endSeconds,
      rawText,
      normalizedText: normalizeVttText(rawText),
    },
  };
}

export function splitSubtitleBlocks(
  text: string,
  maxBlocks: number = MAX_SUBTITLE_BLOCKS,
): { ok: true; blocks: string[] } | { ok: false } {
  const normalized = text.replace(/\r\n?/g, "\n");
  const blocks: string[] = [];
  let currentLines: string[] = [];

  const flush = (): boolean => {
    const block = currentLines.join("\n").trim();
    currentLines = [];
    if (!block) {
      return true;
    }
    blocks.push(block);
    return blocks.length <= maxBlocks;
  };

  for (const line of normalized.split("\n")) {
    if (line.trim() === "") {
      if (!flush()) {
        return { ok: false };
      }
      continue;
    }
    currentLines.push(line);
  }

  if (!flush()) {
    return { ok: false };
  }
  return { ok: true, blocks };
}

function determineQualityStatus(params: {
  syntacticallyValidCueCount: number;
  informativeCharCount: number;
  informativeCueRatio: number;
  isolatedInvalidCount: number;
  duplicateAdjacentCount: number;
  overlapCount: number;
  shortCueCount: number;
}): SubtitleQualityStatus {
  const {
    syntacticallyValidCueCount,
    informativeCharCount,
    informativeCueRatio,
    isolatedInvalidCount,
    duplicateAdjacentCount,
    overlapCount,
    shortCueCount,
  } = params;

  if (
    syntacticallyValidCueCount === 0 ||
    informativeCharCount < SUBTITLE_QUALITY_LIMITS.minTotalInformativeChars ||
    informativeCueRatio < SUBTITLE_QUALITY_LIMITS.minInformativeCueRatio
  ) {
    return "unusable";
  }

  if (
    isolatedInvalidCount > 0 ||
    duplicateAdjacentCount > 0 ||
    overlapCount > 0 ||
    shortCueCount > 0 ||
    informativeCueRatio < SUBTITLE_QUALITY_LIMITS.warnInformativeCueRatio
  ) {
    return "warning";
  }

  return "usable";
}

export async function parseSubtitleText(
  text: string,
  sourceType: SubtitleSourceType,
): Promise<SubtitleParseResult> {
  const split = splitSubtitleBlocks(text);
  if (!split.ok) {
    return {
      ok: false,
      error: {
        code: "SUBTITLE_TOO_MANY_BLOCKS",
        message: `字幕块超过 ${MAX_SUBTITLE_BLOCKS} 个，已停止解析。`,
        details: { maxBlocks: MAX_SUBTITLE_BLOCKS },
      },
    };
  }

  const issues: SubtitleIssue[] = [];
  const segments: SubtitleSegment[] = [];
  let syntacticallyValidCueCount = 0;
  let isolatedInvalidCount = 0;
  let uninformativeCueCount = 0;

  for (let blockIndex = 0; blockIndex < split.blocks.length; blockIndex += 1) {
    const block = split.blocks[blockIndex] ?? "";
    const parsed =
      sourceType === "uploaded_srt"
        ? parseSrtCue(block, blockIndex)
        : parseVttCue(block, blockIndex);

    if (parsed.kind === "skip") {
      continue;
    }

    if (parsed.kind === "invalid") {
      isolatedInvalidCount += 1;
      issues.push({
        code: parsed.code,
        message: parsed.message,
        sourceBlockIndex: blockIndex,
      });
      continue;
    }

    syntacticallyValidCueCount += 1;
    const cue = parsed.cue;
    const informativeChars = countInformativeChars(cue.normalizedText);
    if (informativeChars === 0) {
      uninformativeCueCount += 1;
      issues.push({
        code: "UNINFORMATIVE_TEXT",
        message: "该 cue 没有可用的字母或数字信息。",
        sourceBlockIndex: cue.sourceBlockIndex,
      });
    }

    if (!cue.rawText || !cue.normalizedText) {
      isolatedInvalidCount += 1;
      issues.push({
        code: "EMPTY_TEXT",
        message: "该 cue 没有正文，无法进入本地草稿。",
        sourceBlockIndex: cue.sourceBlockIndex,
      });
      continue;
    }

    segments.push({
      segmentId: "",
      segmentIndex: segments.length,
      sourceBlockIndex: cue.sourceBlockIndex,
      startSeconds: cue.startSeconds,
      endSeconds: cue.endSeconds,
      rawText: cue.rawText,
      normalizedText: cue.normalizedText,
    });
  }

  let duplicateAdjacentCount = 0;
  let overlapCount = 0;
  let shortCueCount = 0;
  let informativeCharCount = 0;
  let earliestStartSeconds: number | null = null;
  let latestEndSeconds: number | null = null;

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment) {
      continue;
    }

    informativeCharCount += countInformativeChars(segment.normalizedText);
    earliestStartSeconds =
      earliestStartSeconds === null
        ? segment.startSeconds
        : Math.min(earliestStartSeconds, segment.startSeconds);
    latestEndSeconds =
      latestEndSeconds === null
        ? segment.endSeconds
        : Math.max(latestEndSeconds, segment.endSeconds);

    const duration = segment.endSeconds - segment.startSeconds;
    if (duration > 0 && duration < SUBTITLE_QUALITY_LIMITS.shortCueSeconds) {
      shortCueCount += 1;
      issues.push({
        code: "SHORT_CUE",
        message: "片段时长小于初始验证阈值。",
        sourceBlockIndex: segment.sourceBlockIndex,
        segmentIndex: segment.segmentIndex,
      });
    }

    const previous = segments[index - 1];
    if (!previous) {
      continue;
    }

    if (segment.normalizedText === previous.normalizedText) {
      duplicateAdjacentCount += 1;
      issues.push({
        code: "DUPLICATE_TEXT",
        message: "相邻片段文本完全相同。",
        sourceBlockIndex: segment.sourceBlockIndex,
        segmentIndex: segment.segmentIndex,
      });
    }

    if (
      segment.startSeconds <
      previous.endSeconds - SUBTITLE_QUALITY_LIMITS.timeEpsilonSeconds
    ) {
      overlapCount += 1;
      issues.push({
        code: "OVERLAP",
        message: "相邻片段存在时间重叠。",
        sourceBlockIndex: segment.sourceBlockIndex,
        segmentIndex: segment.segmentIndex,
      });
    }
  }

  const informativeCueRatio =
    syntacticallyValidCueCount === 0
      ? 0
      : (syntacticallyValidCueCount - uninformativeCueCount) /
        syntacticallyValidCueCount;

  const status = determineQualityStatus({
    syntacticallyValidCueCount,
    informativeCharCount,
    informativeCueRatio,
    isolatedInvalidCount,
    duplicateAdjacentCount,
    overlapCount,
    shortCueCount,
  });

  const trackHash = await computeTrackHash(segments);
  const segmentsWithIds: SubtitleSegment[] = segments.map((segment) => ({
    ...segment,
    segmentId: `local:${trackHash}:${segment.segmentIndex}`,
  }));

  issues.sort(
    (left, right) =>
      left.sourceBlockIndex - right.sourceBlockIndex ||
      (left.segmentIndex ?? -1) - (right.segmentIndex ?? -1),
  );

  const quality: SubtitleQualityReport = {
    status,
    sourceType,
    trackHash,
    totalBlocks: split.blocks.length,
    syntacticallyValidCueCount,
    validSegmentCount: segmentsWithIds.length,
    isolatedInvalidCount,
    uninformativeCueCount,
    duplicateAdjacentCount,
    overlapCount,
    shortCueCount,
    informativeCharCount,
    informativeCueRatio,
    earliestStartSeconds,
    latestEndSeconds,
    issues,
  };

  const track: SubtitleTrack = {
    sourceType,
    trackHash,
    segments: segmentsWithIds,
    quality,
  };

  return { ok: true, track };
}
