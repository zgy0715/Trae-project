import type { SubtitleParseError } from "./types";

export type SubtitleDecodeResult =
  | { ok: true; text: string; encoding: "utf-8" | "utf-16le" | "utf-16be" }
  | { ok: false; error: SubtitleParseError };

export function decodeSubtitleBytes(buffer: ArrayBuffer): SubtitleDecodeResult {
  const bytes = new Uint8Array(buffer);
  let encoding: "utf-8" | "utf-16le" | "utf-16be" = "utf-8";

  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      encoding = "utf-16le";
    } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      encoding = "utf-16be";
    }
  }

  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (text.includes("\uFFFD")) {
      return {
        ok: false,
        error: {
          code: "SUBTITLE_DECODE_FAILED",
          message: "字幕包含替换字符，无法可靠解码。",
        },
      };
    }
    return { ok: true, text, encoding };
  } catch {
    return {
      ok: false,
      error: {
        code: "SUBTITLE_DECODE_FAILED",
        message: "无法按 UTF-8 / UTF-16 严格解码该字幕文件。",
        details: { encoding },
      },
    };
  }
}
