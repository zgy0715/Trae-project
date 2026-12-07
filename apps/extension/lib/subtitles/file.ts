import { MAX_SUBTITLE_FILE_BYTES } from "./constants";
import { decodeSubtitleBytes } from "./decode";
import { detectSubtitleFormat } from "./format";
import { parseSubtitleText } from "./parse";
import type {
  SubtitleFileLike,
  SubtitleParseError,
  SubtitleParseResult,
} from "./types";

function fileTooLargeError(size: number): SubtitleParseError {
  return {
    code: "SUBTITLE_FILE_TOO_LARGE",
    message: `字幕文件超过 ${MAX_SUBTITLE_FILE_BYTES} 字节上限。`,
    details: { size, maxBytes: MAX_SUBTITLE_FILE_BYTES },
  };
}

export async function parseSubtitleFile(
  file: SubtitleFileLike,
): Promise<SubtitleParseResult> {
  if (file.size > MAX_SUBTITLE_FILE_BYTES) {
    return { ok: false, error: fileTooLargeError(file.size) };
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return {
      ok: false,
      error: {
        code: "SUBTITLE_READ_FAILED",
        message: "无法读取所选字幕文件。",
      },
    };
  }

  if (buffer.byteLength > MAX_SUBTITLE_FILE_BYTES) {
    return { ok: false, error: fileTooLargeError(buffer.byteLength) };
  }

  const decoded = decodeSubtitleBytes(buffer);
  if (!decoded.ok) {
    return { ok: false, error: decoded.error };
  }

  const format = detectSubtitleFormat(file.name, decoded.text);
  if (!format.ok) {
    return { ok: false, error: format.error };
  }

  return parseSubtitleText(decoded.text, format.sourceType);
}
