/**
 * 页面字幕覆盖度校验。
 *
 * B 站切换分 P/自动连播时，播放器或字幕接口可能短暂返回上一个视频的轨道；
 * BV 与分 P 都对得上，但字幕只覆盖视频的一小段。这里用「字幕结束时间 vs
 * 视频时长」做最后一道保险：可疑轨道不进入解析，避免把别的视频的证据
 * 写进当前视频。
 */

/** 字幕至少覆盖视频时长的这个比例，才允许进入解析。 */
export const MIN_PAGE_TRACK_COVERAGE = 0.5;

/** 允许字幕结束时间略微超出视频时长（片尾字幕、取整误差）。 */
const END_TOLERANCE_SECONDS = 10;

export interface PageTrackCoverage {
  plausible: boolean;
  /** 字幕结束时间 / 视频时长；任一未知时为 null。 */
  ratio: number | null;
  lastEndSeconds: number | null;
  durationSeconds: number | null;
}

export function assessPageTrackCoverage(
  lastEndSeconds: number | null,
  durationSeconds: number | null | undefined,
): PageTrackCoverage {
  const duration =
    typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : null;
  const lastEnd =
    typeof lastEndSeconds === "number" && Number.isFinite(lastEndSeconds)
      ? lastEndSeconds
      : null;

  if (lastEnd === null || duration === null) {
    // 时长未知时无法判断，交给后续流程，不伪造失败。
    return { plausible: true, ratio: null, lastEndSeconds: lastEnd, durationSeconds: duration };
  }

  const ratio = lastEnd / duration;
  const withinDuration = lastEnd <= duration + END_TOLERANCE_SECONDS;
  return {
    plausible: withinDuration && ratio >= MIN_PAGE_TRACK_COVERAGE,
    ratio,
    lastEndSeconds: lastEnd,
    durationSeconds: duration,
  };
}