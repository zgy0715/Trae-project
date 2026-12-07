/** TV-03 初始工程上限；不是“最优字幕规模”。 */
export const MAX_SUBTITLE_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_SUBTITLE_BLOCKS = 20_000;

/** TV-03 初始非语音标记集合；只在方括号/圆括号内整体匹配，避免误删正常正文。 */
export const NON_SPEECH_MARKERS = [
  "Music",
  "音乐",
  "Applause",
  "Laughter",
  "掌声",
  "笑声",
  "背景音乐",
] as const;

/**
 * TV-03 初始质量阈值，代码、测试和文档共用同一份定义。
 * 这些值只用于当前阶段可复现验证，不宣称最优。
 */
export const SUBTITLE_QUALITY_LIMITS = {
  shortCueSeconds: 0.4,
  minTotalInformativeChars: 20,
  minInformativeCueRatio: 0.2,
  warnInformativeCueRatio: 0.6,
  timeEpsilonSeconds: 0.001,
} as const;
