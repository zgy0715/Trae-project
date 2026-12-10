/**
 * 把页面字幕桥读到的片段转成统一的 SubtitleTrack。
 *
 * 来源固定为 `page_visible`；质量报告只描述本次真实读到的内容，
 * 不套用文件解析的阈值，也不伪造 warning。
 */

import { computeTrackHash } from "./hash";
import { normalizeWhitespace } from "./normalize";
import type { SubtitleQualityReport, SubtitleSegment, SubtitleTrack } from "./types";

export interface PageSubtitleInput {
  lang: string;
  lanDoc: string;
  segments: { start: number; end: number; text: string }[];
}

export async function buildPageTrack(input: PageSubtitleInput): Promise<SubtitleTrack> {
  const segments: SubtitleSegment[] = input.segments.map((raw, index) => {
    const text = normalizeWhitespace(raw.text);
    return {
      segmentId: `page:${index}`,
      segmentIndex: index,
      sourceBlockIndex: index,
      startSeconds: raw.start,
      endSeconds: raw.end,
      rawText: raw.text,
      normalizedText: text,
    };
  });

  const trackHash = await computeTrackHash(segments);
  const informativeCharCount = segments.reduce(
    (total, segment) => total + segment.normalizedText.length,
    0,
  );
  const quality: SubtitleQualityReport = {
    status: segments.length > 0 ? "usable" : "unusable",
    sourceType: "page_visible",
    trackHash,
    totalBlocks: input.segments.length,
    syntacticallyValidCueCount: segments.length,
    validSegmentCount: segments.length,
    isolatedInvalidCount: 0,
    uninformativeCueCount: 0,
    duplicateAdjacentCount: 0,
    overlapCount: 0,
    shortCueCount: 0,
    informativeCharCount,
    informativeCueRatio: segments.length > 0 ? 1 : 0,
    earliestStartSeconds: segments[0]?.startSeconds ?? null,
    latestEndSeconds: segments[segments.length - 1]?.endSeconds ?? null,
    issues: [],
  };

  return {
    sourceType: "page_visible",
    trackHash,
    segments,
    quality,
  };
}