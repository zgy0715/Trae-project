import type { SubtitleParseError, SubtitleSourceType } from "./types";

export type SubtitleFormatDetection =
  | { ok: true; sourceType: SubtitleSourceType }
  | { ok: false; error: SubtitleParseError };

function hasVttHeader(text: string): boolean {
  return /^WEBVTT(?:\s|$)/.test(text.trimStart());
}

function looksLikeSrt(text: string): boolean {
  return /^\s*\d{1,3}:\d{1,2}:\d{1,2}[,.]\d{1,3}\s*-->/m.test(text);
}

export function detectSubtitleFormat(
  fileName: string,
  text: string,
): SubtitleFormatDetection {
  const lowerName = fileName.toLowerCase();
  const vttHeader = hasVttHeader(text);

  if (lowerName.endsWith(".srt")) {
    if (vttHeader) {
      return {
        ok: false,
        error: {
          code: "SUBTITLE_FORMAT_MISMATCH",
          message: "文件扩展名是 .srt，但内容以 WEBVTT 开头；请确认字幕格式。",
        },
      };
    }
    return { ok: true, sourceType: "uploaded_srt" };
  }

  if (lowerName.endsWith(".vtt")) {
    if (!vttHeader) {
      return {
        ok: false,
        error: {
          code: "SUBTITLE_FORMAT_MISMATCH",
          message: "文件扩展名是 .vtt，但缺少 WEBVTT 头；请确认字幕格式。",
        },
      };
    }
    return { ok: true, sourceType: "uploaded_vtt" };
  }

  if (vttHeader) {
    return { ok: true, sourceType: "uploaded_vtt" };
  }
  if (looksLikeSrt(text)) {
    return { ok: true, sourceType: "uploaded_srt" };
  }

  return {
    ok: false,
    error: {
      code: "SUBTITLE_FORMAT_UNSUPPORTED",
      message: "只支持 .srt 与 .vtt 字幕文件。",
      details: { fileName },
    },
  };
}
