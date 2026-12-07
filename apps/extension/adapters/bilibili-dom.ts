import type { PlayerState } from "@knowflow/contracts";

import type { PageObservation } from "./types";

/**
 * 从真实 DOM 读取一次页面快照。
 *
 * 说明：
 * - CID 暂未读取。B 站把 CID 放在页面上下文/播放器接口里，必须先在真实页面 Spike
 *   再决定可靠来源（docs/14 TV-02）；在确认前只用 p 参数作为 part_key。
 * - 选择器按当前 B 站桌面页结构编写，页面改版时这里最先失效，需要人工回归。
 */

const TITLE_SELECTORS = [
  "h1.video-title",
  "#viewbox_report h1",
  ".video-info-title-inner h1.video-title",
  ".video-title",
];

const UPLOADER_SELECTORS = ["a.up-name", ".up-name", ".up-info--name a"];

function readText(selectors: string[]): string | undefined {
  for (const selector of selectors) {
    const element = document.querySelector<HTMLElement>(selector);
    const text = element?.textContent?.replace(/\s+/g, " ").trim();
    if (text) {
      return text;
    }
  }
  return undefined;
}

function readPlayerState(): PlayerState {
  const video = document.querySelector<HTMLVideoElement>("video");
  if (!video) {
    return "missing";
  }
  // HAVE_METADATA 及以上才视为可读取时长的就绪状态。
  return video.readyState >= 1 ? "ready" : "loading";
}

export function readPageObservation(): PageObservation {
  return {
    href: window.location.href,
    documentTitle: document.title,
    headingTitle: readText(TITLE_SELECTORS),
    uploaderName: readText(UPLOADER_SELECTORS),
    playerState: readPlayerState(),
  };
}

/** 用于“是否值得重新计算”的廉价签名，避免每 600ms 重渲染。 */
export function pageObservationSignature(observation: PageObservation): string {
  return [
    observation.href,
    observation.documentTitle,
    observation.headingTitle ?? "",
    observation.uploaderName ?? "",
    observation.cid ?? "",
    observation.playerState,
  ].join("\u0001");
}
