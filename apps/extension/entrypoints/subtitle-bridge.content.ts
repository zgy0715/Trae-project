/**
 * MAIN world 字幕桥。
 *
 * 运行在 B 站页面自己的上下文里，用页面会话请求 `x/player/v2` 读取当前分 P 的
 * 字幕轨；不接触扩展令牌，不新增 host 权限。结果通过 `window.postMessage`
 * 回给隔离世界的面板（`lib/page-subtitles.ts`）。
 */

interface BilibiliSubtitleItem {
  id?: number;
  cid?: number;
  lan?: string;
  lan_doc?: string;
  ai_status?: number;
  ai_type?: number;
  subtitle_url?: string;
  url?: string;
}

interface BilibiliPlayerV2 {
  code?: number;
  message?: string;
  data?: {
    login_mid?: number;
    need_login_subtitle?: boolean;
    subtitle?: {
      subtitles?: BilibiliSubtitleItem[];
      list?: BilibiliSubtitleItem[];
    };
  };
}

interface BilibiliBodyItem {
  from?: number;
  to?: number;
  content?: string;
  start?: number;
  end?: number;
  text?: string;
}

interface PageState {
  bvid?: string;
  p?: number;
  videoData?: {
    bvid?: string;
    cid?: number;
    pages?: { cid?: number; page?: number }[];
  };
}

import { resolvePageIdentity } from "../lib/subtitles/page-identity";

const PANEL_SOURCE = "knowflow-panel";
const BRIDGE_SOURCE = "knowflow-bridge";

export default defineContentScript({
  matches: ["https://www.bilibili.com/video/*"],
  world: "MAIN",
  runAt: "document_idle",
  main() {
    window.addEventListener("message", (event) => {
      if (event.source !== window) {
        return;
      }
      const data = event.data as
        | { source?: string; type?: string; requestId?: string }
        | null;
      if (!data || data.source !== PANEL_SOURCE || data.type !== "READ_SUBTITLES") {
        return;
      }
      void readSubtitles(String(data.requestId ?? ""));
    });
  },
});

function post(message: Record<string, unknown>): void {
  window.postMessage(
    { source: BRIDGE_SOURCE, type: "READ_SUBTITLES_RESULT", ...message },
    "*",
  );
}

function pickTrack(
  items: BilibiliSubtitleItem[],
  cid: number,
): BilibiliSubtitleItem | null {
  // 只接受属于当前分 P 的轨道；明确带了别的 cid 的一律排除，避免串字幕。
  const pool = items.filter(
    (item) => item.cid === undefined || String(item.cid) === String(cid),
  );
  if (pool.length === 0) {
    return null;
  }
  const isChinese = (item: BilibiliSubtitleItem): boolean =>
    (item.lan ?? "").toLowerCase().startsWith("zh");
  const isAi = (item: BilibiliSubtitleItem): boolean =>
    item.lan === "ai-zh" || (item.ai_status ?? 0) > 0 || (item.ai_type ?? 0) > 0;
  return (
    pool.find((item) => isChinese(item) && !isAi(item)) ??
    pool.find((item) => item.lan === "ai-zh") ??
    pool.find((item) => isChinese(item)) ??
    pool[0] ??
    null
  );
}

function normalizeUrl(raw: string): string {
  const url = raw.trim();
  if (url.startsWith("//")) {
    return `https:${url}`;
  }
  return url;
}

async function readSubtitles(requestId: string): Promise<void> {
  const state = (window as unknown as { __INITIAL_STATE__?: PageState })
    .__INITIAL_STATE__;
  const identity = resolvePageIdentity({
    urlBvid: window.location.pathname.match(/BV[0-9A-Za-z]+/)?.[0] ?? null,
    stateBvid: state?.videoData?.bvid ?? state?.bvid ?? null,
    urlPart: new URLSearchParams(window.location.search).get("p"),
    statePart: state?.p,
    pages: state?.videoData?.pages ?? [],
    videoDataCid: state?.videoData?.cid,
  });
  if (!identity.ok) {
    post({
      requestId,
      ok: false,
      code: identity.code,
      message: identity.message,
    });
    return;
  }
  const { bvid, cid, part } = identity;

  let payload: BilibiliPlayerV2;
  try {
    const response = await fetch(
      `https://api.bilibili.com/x/player/v2?bvid=${encodeURIComponent(bvid)}&cid=${cid}`,
      { credentials: "include" },
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    payload = (await response.json()) as BilibiliPlayerV2;
  } catch {
    post({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: "字幕接口请求失败，可以重试或上传字幕。",
    });
    return;
  }

  const data = payload?.data;
  const tracks = data?.subtitle?.subtitles ?? data?.subtitle?.list ?? [];
  if (data?.need_login_subtitle === true) {
    post({
      requestId,
      ok: false,
      code: "LOGIN_REQUIRED",
      message: "登录 B 站后才能读取这个视频的字幕。",
    });
    return;
  }
  if (tracks.length === 0) {
    post({
      requestId,
      ok: false,
      code: (data?.login_mid ?? 0) === 0 ? "LOGIN_REQUIRED" : "NO_SUBTITLE",
      message:
        (data?.login_mid ?? 0) === 0
          ? "登录 B 站后才能读取这个视频的字幕。"
          : "这个视频没有可读的字幕轨。",
    });
    return;
  }

  const track = pickTrack(tracks, cid);
  const rawUrl = track?.subtitle_url ?? track?.url;
  if (!track || !rawUrl) {
    post({
      requestId,
      ok: false,
      code: "NO_SUBTITLE",
      message: "这个视频没有可用的字幕文件。",
    });
    return;
  }

  let body: { body?: BilibiliBodyItem[] };
  try {
    const response = await fetch(normalizeUrl(rawUrl), { credentials: "omit" });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    body = (await response.json()) as { body?: BilibiliBodyItem[] };
  } catch {
    post({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: "字幕文件下载失败，可以重试或上传字幕。",
    });
    return;
  }

  const segments = (Array.isArray(body.body) ? body.body : [])
    .map((item) => ({
      start: Number(item.from ?? item.start),
      end: Number(item.to ?? item.end),
      text: String(item.content ?? item.text ?? "").replace(/\s+/g, " ").trim(),
    }))
    .filter(
      (item) =>
        Number.isFinite(item.start) &&
        Number.isFinite(item.end) &&
        item.end > item.start &&
        item.text.length > 0,
    );

  if (segments.length === 0) {
    post({
      requestId,
      ok: false,
      code: "EMPTY_SUBTITLE",
      message: "这个视频的字幕是空的。",
    });
    return;
  }

  post({
    requestId,
    ok: true,
    bvid,
    cid: String(cid),
    part: part === null ? null : String(part),
    lang: track.lan ?? "unknown",
    lanDoc: track.lan_doc ?? "",
    segments,
  });
}