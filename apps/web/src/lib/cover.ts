import type { CSSProperties } from "react";

/**
 * 色卡封面：数据库里没有 B 站封面地址，用 id 稳定映射到一组低饱和色调。
 * 只做背景与文字色，不生成图片、不请求网络、不落库。
 */

export interface CoverTone {
  bg: string;
  ink: string;
}

const TONES: CoverTone[] = [
  { bg: "#e2eaf6", ink: "#26456f" }, // 雾蓝
  { bg: "#e4eee5", ink: "#2b5a45" }, // 苔绿
  { bg: "#f4e7dc", ink: "#7a4526" }, // 陶土
  { bg: "#ebe5f5", ink: "#4a3a74" }, // 藕紫
  { bg: "#f2ecdd", ink: "#6b5626" }, // 沙金
  { bg: "#e0ecef", ink: "#295a63" }, // 灰青
];

export type CoverStyle = CSSProperties & {
  "--cover-bg": string;
  "--cover-ink": string;
};

/** djb2 哈希：同一个 id 永远落在同一个色调，刷新不跳色。 */
export function coverTone(seed: string): CoverTone {
  let hash = 5381;
  for (let index = 0; index < seed.length; index += 1) {
    hash = ((hash << 5) + hash + seed.charCodeAt(index)) >>> 0;
  }
  return TONES[hash % TONES.length] ?? TONES[0]!;
}

export function coverStyle(seed: string): CoverStyle {
  const tone = coverTone(seed);
  return { "--cover-bg": tone.bg, "--cover-ink": tone.ink };
}
