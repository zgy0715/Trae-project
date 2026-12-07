import type { SubtitleSegment } from "./types";

export async function sha256HexUtf8(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * 规范化语义哈希，不是原始文件字节哈希。
 * 只包含有效片段的解析后时间与 normalizedText，按文件顺序。
 */
export async function computeTrackHash(
  segments: Pick<SubtitleSegment, "startSeconds" | "endSeconds" | "normalizedText">[],
): Promise<string> {
  const canonical = JSON.stringify(
    segments.map((segment) => [
      segment.startSeconds,
      segment.endSeconds,
      segment.normalizedText,
    ]),
  );
  return sha256HexUtf8(canonical);
}
