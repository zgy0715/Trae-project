import type { VideoListItem } from "@knowflow/contracts";

export interface VideoStatus {
  label: string;
  tone: string;
}

/** 视频解析状态的统一文案与徽章色调，视频库、队列与首页共用。 */
export function statusOf(video: VideoListItem): VideoStatus {
  switch (video.analysis_status) {
    case "succeeded":
      return { label: "已解析", tone: "is-ok" };
    case "failed":
      return { label: "失败", tone: "is-error" };
    case "processing": {
      const progress = video.active_job?.progress;
      return {
        label: typeof progress === "number" ? `解析中 ${Math.round(progress * 100)}%` : "解析中",
        tone: "is-processing",
      };
    }
    case "queued":
      return { label: "排队中", tone: "is-processing" };
    default:
      return canAnalyze(video)
        ? { label: "待解析", tone: "is-idle" }
        : { label: "无字幕", tone: "is-idle" };
  }
}

export function canAnalyze(video: VideoListItem): boolean {
  return video.subtitle_status === "ready" && video.segment_count > 0;
}
