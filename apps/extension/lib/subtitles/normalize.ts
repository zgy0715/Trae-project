/**
 * 字幕文本规范化。
 *
 * SRT 与 VTT 规则不同：
 * - SRT 不解释 HTML 标签/实体；
 * - VTT 去标签、实体只解码一次，并统一空白。
 */

import { NON_SPEECH_MARKERS } from "./constants";

const VTT_TAG_PATTERN = /<[^>]*>/g;
const VTT_ENTITY_PATTERN = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|nbsp);/g;

export function normalizeWhitespace(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** 去掉 VTT 标签但保留标签内正文；不执行或注入任何 HTML。 */
export function stripVttTags(text: string): string {
  return text.replace(VTT_TAG_PATTERN, "");
}

function decodeEntity(entity: string): string {
  switch (entity) {
    case "amp":
      return "&";
    case "lt":
      return "<";
    case "gt":
      return ">";
    case "quot":
      return "\"";
    case "nbsp":
      return "\u00a0";
    default:
      break;
  }

  if (entity.startsWith("#x") || entity.startsWith("#X")) {
    return codePointToString(Number.parseInt(entity.slice(2), 16), entity);
  }
  if (entity.startsWith("#")) {
    return codePointToString(Number.parseInt(entity.slice(1), 10), entity);
  }
  return `&${entity};`;
}

function codePointToString(codePoint: number, originalEntity: string): string {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return `&${originalEntity};`;
  }
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return `&${originalEntity};`;
  }
}

/** 只扫描原始字符串一次，所以 `&amp;lt;` 只会变成 `&lt;`。 */
export function decodeVttEntitiesOnce(text: string): string {
  return text.replace(VTT_ENTITY_PATTERN, (_match, entity: string) => decodeEntity(entity));
}

export function normalizeVttText(rawText: string): string {
  return normalizeWhitespace(decodeVttEntitiesOnce(stripVttTags(rawText)));
}

export function normalizeSrtText(rawText: string): string {
  return normalizeWhitespace(rawText);
}

/** 质量统计前剥离常见非语音标记；正常正文中的同名词不删。 */
export function stripMusicMarkers(text: string): string {
  let result = text;
  for (const marker of NON_SPEECH_MARKERS) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result
      .replace(new RegExp(`\\[\\s*${escaped}\\s*\\]`, "gi"), " ")
      .replace(new RegExp(`[（(]\\s*${escaped}\\s*[）)]`, "gi"), " ");
  }
  return result;
}

/** 有效信息字符 = Unicode 字母或数字；音乐符号、标点、空白不计。 */
export function countInformativeChars(text: string): number {
  const matches = stripMusicMarkers(text).match(/[\p{L}\p{N}]/gu);
  return matches ? matches.length : 0;
}
