import { buildVideoKey, type VideoContext } from "@knowflow/contracts";

import type {
  IdentityResolution,
  PageObservation,
  VideoPlatformAdapter,
} from "./types";

/**
 * B 站视频页适配器（第一版）。
 *
 * 已实现：BV 识别、p 参数识别、标题清洗、原始 URL 保留、稳定 video_key。
 * 未实现：CID 可靠获取（需要真实页面 Spike）、可见字幕、播放器 seek。
 * 因此本文件通过测试不代表“已支持 B 站”，只代表离线解析规则可验证。
 */

const BILIBILI_HOSTS = new Set(["www.bilibili.com", "bilibili.com"]);
const BV_PATTERN = /^BV[0-9A-Za-z]{10}$/;
const VIDEO_PATH_PATTERN = /^\/(?:[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?\/)?video\/([^/]+)\/?$/;
const PART_PATTERN = /^\d+$/;

const GENERIC_TITLES = new Set([
  "哔哩哔哩",
  "bilibili",
  "哔哩哔哩_bilibili",
  "哔哩哔哩 (゜-゜)つロ 干杯~-bilibili",
  "哔哩哔哩 (゜-゜)つロ 干杯~",
]);

const TITLE_SUFFIX_PATTERNS = [
  /[\s]*[-_–—]\s*哔哩哔哩(?:\s*[-_]\s*bilibili)?\s*$/i,
  /[\s]*[-_–—]\s*bilibili\s*$/i,
];

/** 清除 document.title 常见后缀；不猜测标题内容，清空后交由 UI 显示“待识别”。 */
export function cleanBilibiliTitle(rawTitle: string): string {
  let title = rawTitle.replace(/\s+/g, " ").trim();
  if (!title || GENERIC_TITLES.has(title.toLowerCase())) {
    return "";
  }
  for (const pattern of TITLE_SUFFIX_PATTERNS) {
    title = title.replace(pattern, "").trim();
  }
  if (!title || GENERIC_TITLES.has(title.toLowerCase())) {
    return "";
  }
  return title;
}

/** 多 P 页面 h1 是合集名，document.title 才是当前分 P 标题；带章节编号时优先分 P。 */
export function pickBilibiliTitle(
  headingTitle: string | undefined,
  documentTitle: string | undefined,
): string {
  const heading = cleanBilibiliTitle(headingTitle ?? "");
  const document = cleanBilibiliTitle(documentTitle ?? "");
  if (!heading) return document;
  if (!document || document === heading) return heading;
  return /^\d+(?:\.\d+)+/.test(document) ? document : heading;
}

export function isUsableTitle(title: string): boolean {
  const normalized = title.trim();
  return normalized.length > 0 && !GENERIC_TITLES.has(normalized.toLowerCase());
}

function unsupported(  reason: Extract<IdentityResolution, { status: "unsupported" }>["reason"],
  message: string,
): IdentityResolution {
  return { status: "unsupported", reason, message };
}

function incomplete(
  reason: Extract<IdentityResolution, { status: "identity_incomplete" }>["reason"],
  message: string,
): IdentityResolution {
  return { status: "identity_incomplete", reason, message };
}

function normalizePartNumber(rawPart: string | null): number | null {
  if (rawPart === null) {
    return 1;
  }
  if (!PART_PATTERN.test(rawPart)) {
    return null;
  }
  const partNumber = Number(rawPart);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1) {
    return null;
  }
  return partNumber;
}

export function readBilibiliIdentity(observation: PageObservation): IdentityResolution {
  let url: URL;
  try {
    url = new URL(observation.href);
  } catch {
    return unsupported("invalid_url", "当前页面 URL 无法解析，已停止识别。");
  }

  if (!BILIBILI_HOSTS.has(url.hostname)) {
    return unsupported("not_bilibili", "当前页面不是 B 站视频页，KnowFlow 不会提交分析。");
  }

  const pathMatch = VIDEO_PATH_PATTERN.exec(url.pathname);
  if (!pathMatch) {
    return unsupported(
      "not_video_page",
      "当前页面不是普通 B 站视频页；首版只支持 /video/BV... 页面（含 /zh-Hans/ 前缀）。",
    );
  }

  const platformVideoId = pathMatch[1] ?? "";
  if (/^av\d+$/i.test(platformVideoId)) {
    return unsupported(
      "av_url_not_supported",
      "该页面使用 av 号，第一版只识别 BV 号；请打开 BV 形式的视频页。",
    );
  }
  if (!BV_PATTERN.test(platformVideoId)) {
    return incomplete(
      "bv_id_invalid",
      "未识别到合法的 BV 号，视频身份不完整，禁止提交分析。",
    );
  }

  const partNumber = normalizePartNumber(url.searchParams.get("p"));
  if (partNumber === null) {
    return incomplete(
      "part_param_invalid",
      "分 P 参数不合法，无法确定视频身份，禁止提交分析。",
    );
  }

  const partKey = String(partNumber);
  const title = pickBilibiliTitle(observation.headingTitle, observation.documentTitle);
  const uploaderName = observation.uploaderName?.trim() || undefined;
  const cid = observation.cid?.trim() || undefined;

  const context: VideoContext = {
    platform: "bilibili",
    platformVideoId,
    partKey,
    partNumber,
    title,
    originalUrl: observation.href,
    pageVideoKey: buildVideoKey("bilibili", platformVideoId, partKey),
    playerState: observation.playerState,
    ...(cid ? { cid } : {}),
    ...(uploaderName ? { uploaderName } : {}),
  };

  return { status: "ready", context };
}

export function matchesBilibiliVideoUrl(url: string): boolean {
  return readBilibiliIdentity({
    href: url,
    documentTitle: "",
    playerState: "missing",
  }).status === "ready";
}

export function createBilibiliAdapter(): VideoPlatformAdapter {
  return {
    platform: "bilibili",
    matches: matchesBilibiliVideoUrl,
    readIdentity: readBilibiliIdentity,
  };
}
