/**
 * 播放进度采集：只读当前 HTML5 播放器的 currentTime/duration。
 *
 * 不调用 play/pause，不改变播放状态；页面没有播放器、元数据未就绪或位置
 * 还没到可恢复的阈值时返回 null，避免把“刚打开”写成一条继续看记录。
 */

/** 与服务端 MIN_RESUME_SECONDS 保持一致。 */
export const PROGRESS_MIN_SECONDS = 5;

export interface ProgressSnapshot {
  positionSeconds: number;
  durationSeconds: number | null;
}

export function readProgressSnapshot(
  video: HTMLVideoElement | null,
): ProgressSnapshot | null {
  if (!video || video.readyState < 1) {
    return null;
  }
  const position = video.currentTime;
  if (!Number.isFinite(position) || position < PROGRESS_MIN_SECONDS) {
    return null;
  }
  const duration =
    Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
  // 个别播放器在切 P 瞬间会报出超出新时长的旧位置，按新时长收边。
  const bounded = duration === null ? position : Math.min(position, duration);
  return { positionSeconds: Math.round(bounded * 10) / 10, durationSeconds: duration };
}