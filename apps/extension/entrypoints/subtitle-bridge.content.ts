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
    aid?: number;
    bvid?: string;
    cid?: number;
    login_mid?: number;
    need_login_subtitle?: boolean;
    subtitle?: {
      subtitles?: BilibiliSubtitleItem[];
      list?: BilibiliSubtitleItem[];
    };
  };
}

interface BilibiliView {
  code?: number;
  message?: string;
  data?: {
    bvid?: string;
    aid?: number;
    cid?: number;
    pages?: { cid?: number; page?: number }[];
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

import {
  favoriteApiError,
  parseFavoriteFolders,
  parseFavoriteVideos,
} from "../lib/bilibili-favorites";
import { resolvePageIdentity } from "../lib/subtitles/page-identity";
import { mixinKey, signWbiQuery } from "../lib/wbi";

const PANEL_SOURCE = "knowflow-panel";
const BRIDGE_SOURCE = "knowflow-bridge";

interface BilibiliNav {
  code?: number;
  data?: {
    isLogin?: boolean;
    mid?: number;
    wbi_img?: { img_url?: string; sub_url?: string };
  };
}

interface BilibiliFavorites {
  code?: number;
  message?: string;
  data?: unknown;
}

export default defineContentScript({
  matches: [
    "https://www.bilibili.com/video/*",
    "https://www.bilibili.com/zh-Hans/video/*",
  ],
  world: "MAIN",
  runAt: "document_idle",
  main() {
    window.addEventListener("message", (event) => {
      if (event.source !== window) {
        return;
      }
      const data = event.data as
        | {
            source?: string;
            type?: string;
            requestId?: string;
            mediaId?: number | string | null;
            page?: number;
          }
        | null;
      if (!data || data.source !== PANEL_SOURCE) {
        return;
      }
      if (data.type === "READ_SUBTITLES") {
        void readSubtitles(String(data.requestId ?? ""));
        return;
      }
      if (data.type === "FETCH_FAVORITES") {
        void readFavorites(
          String(data.requestId ?? ""),
          data.mediaId,
          data.page,
        );
      }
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

function subtitlesOf(
  data: BilibiliPlayerV2["data"],
): BilibiliSubtitleItem[] {
  return data?.subtitle?.subtitles ?? data?.subtitle?.list ?? [];
}

/** AI 字幕只在 wbi/v2 返回；签名失败就当没有，不阻塞手动字幕。 */
async function fetchPlayerWbi(
  aid: number,
  cid: number,
): Promise<BilibiliPlayerV2 | null> {
  try {
    const nav = (await fetchJson(
      "https://api.bilibili.com/x/web-interface/nav",
    )) as BilibiliNav;
    const key = mixinKey(
      nav?.data?.wbi_img?.img_url,
      nav?.data?.wbi_img?.sub_url,
    );
    if (!key) {
      return null;
    }
    const query = signWbiQuery({ aid, cid }, key);
    return (await fetchJson(
      `https://api.bilibili.com/x/player/wbi/v2?${query}`,
    )) as BilibiliPlayerV2;
  } catch {
    return null;
  }
}

function playerMatches(
  data: BilibiliPlayerV2["data"] | undefined,
  bvid: string,
  cid: number,
): boolean {
  if (!data) {
    return false;
  }
  if (data.cid !== undefined && String(data.cid) !== String(cid)) {
    return false;
  }
  if (data.bvid && data.bvid !== bvid) {
    return false;
  }
  return true;
}

async function readSubtitles(requestId: string): Promise<void> {
  const state = (window as unknown as { __INITIAL_STATE__?: PageState })
    .__INITIAL_STATE__;
  const urlBvid = window.location.pathname.match(/BV[0-9A-Za-z]+/)?.[0] ?? null;
  const stateBvid = state?.videoData?.bvid ?? state?.bvid ?? null;
  if (stateBvid && urlBvid && stateBvid !== urlBvid) {
    post({
      requestId,
      ok: false,
      code: "STALE_STATE",
      message: "页面已经切换，刷新后再读取字幕。",
    });
    return;
  }
  const bvid = urlBvid ?? stateBvid;
  if (!bvid) {
    post({
      requestId,
      ok: false,
      code: "NO_STATE",
      message: "页面还没有视频身份，等页面加载完再试。",
    });
    return;
  }

  // 按 BV 取权威分 P：自动连播后页面状态里的 videoData.cid 可能是
  // 上一个视频的 last_play_cid，拿它请求字幕会串到别的视频。
  let view: BilibiliView;
  try {
    view = (await fetchJson(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
    )) as BilibiliView;
  } catch {
    post({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: "视频信息读取失败，可以重试或上传字幕。",
    });
    return;
  }
  if (view?.code !== 0 || !view?.data) {
    post({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: `视频信息读取失败${view?.message ? `：${view.message}` : ""}，可以重试或上传字幕。`,
    });
    return;
  }
  if (view.data.bvid && view.data.bvid !== bvid) {
    post({
      requestId,
      ok: false,
      code: "STALE_STATE",
      message: "页面已经切换，刷新后再读取字幕。",
    });
    return;
  }

  const pages =
    view.data.pages && view.data.pages.length > 0
      ? view.data.pages
      : typeof view.data.cid === "number"
        ? [{ page: 1, cid: view.data.cid }]
        : [];
  const identity = resolvePageIdentity({
    urlBvid: bvid,
    stateBvid: bvid,
    urlPart: new URLSearchParams(window.location.search).get("p"),
    statePart: state?.p,
    pages,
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
  const { cid, part } = identity;
  const aid = Number(view.data.aid);

  let payload: BilibiliPlayerV2;
  try {
    payload = (await fetchJson(
      `https://api.bilibili.com/x/player/v2?bvid=${encodeURIComponent(bvid)}&cid=${cid}`,
    )) as BilibiliPlayerV2;
  } catch {
    post({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: "字幕接口请求失败，可以重试或上传字幕。",
    });
    return;
  }
  if (!playerMatches(payload?.data, bvid, cid)) {
    post({
      requestId,
      ok: false,
      code: "STALE_STATE",
      message: "播放器还停在别的视频，刷新后再读取。",
    });
    return;
  }

  let data = payload?.data;
  let tracks = subtitlesOf(data);
  if (tracks.length === 0 && Number.isFinite(aid)) {
    const wbi = await fetchPlayerWbi(aid, cid);
    if (wbi && playerMatches(wbi.data, bvid, cid)) {
      const wbiTracks = subtitlesOf(wbi.data);
      if (wbiTracks.length > 0) {
        data = wbi.data;
        tracks = wbiTracks;
      }
    }
  }

  if (tracks.length === 0) {
    const needLogin =
      data?.need_login_subtitle === true || (data?.login_mid ?? 0) === 0;
    post({
      requestId,
      ok: false,
      code: needLogin ? "LOGIN_REQUIRED" : "NO_SUBTITLE",
      message: needLogin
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

function postFavorites(message: Record<string, unknown>): void {
  window.postMessage(
    { source: BRIDGE_SOURCE, type: "FETCH_FAVORITES_RESULT", ...message },
    "*",
  );
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

/**
 * 读取当前登录账号的收藏夹：不带 mediaId 时返回文件夹列表，
 * 带 mediaId 时返回该文件夹第一页（20 条）视频元数据。不读取视频内容。
 */
async function readFavorites(
  requestId: string,
  rawMediaId: unknown,
  rawPage: unknown,
): Promise<void> {
  let nav: BilibiliNav;
  try {
    nav = (await fetchJson(
      "https://api.bilibili.com/x/web-interface/nav",
    )) as BilibiliNav;
  } catch {
    postFavorites({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: "读取 B 站登录状态失败，请检查网络后重试。",
    });
    return;
  }
  const mid = nav?.data?.mid;
  if (nav?.code !== 0 || nav?.data?.isLogin !== true || typeof mid !== "number") {
    postFavorites({
      requestId,
      ok: false,
      code: "LOGIN_REQUIRED",
      message: "登录 B 站后才能读取自己的收藏夹。",
    });
    return;
  }

  const hasMediaId = rawMediaId !== null && rawMediaId !== undefined && rawMediaId !== "";
  const mediaId = hasMediaId ? Number(rawMediaId) : null;
  if (mediaId !== null && !Number.isFinite(mediaId)) {
    postFavorites({
      requestId,
      ok: false,
      code: "FAVORITES_UNAVAILABLE",
      message: "收藏夹编号无效，请刷新页面重试。",
    });
    return;
  }

  let payload: BilibiliFavorites;
  try {
    if (mediaId === null) {
      payload = (await fetchJson(
        `https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=${mid}`,
      )) as BilibiliFavorites;
    } else {
      const page = Math.max(1, Math.min(Number(rawPage) || 1, 50));
      payload = (await fetchJson(
        `https://api.bilibili.com/x/v3/fav/resource/list?media_id=${mediaId}` +
          `&pn=${page}&ps=20&platform=web`,
      )) as BilibiliFavorites;
    }
  } catch {
    postFavorites({
      requestId,
      ok: false,
      code: "FETCH_FAILED",
      message: "收藏夹请求失败，请检查网络后重试。",
    });
    return;
  }

  if (payload?.code !== 0) {
    postFavorites({
      requestId,
      ok: false,
      ...favoriteApiError(payload?.code, payload?.message),
    });
    return;
  }

  if (mediaId === null) {
    postFavorites({
      requestId,
      ok: true,
      folders: parseFavoriteFolders(payload.data),
    });
    return;
  }

  const page = Math.max(1, Math.min(Number(rawPage) || 1, 50));
  const parsed = parseFavoriteVideos(payload.data);
  postFavorites({
    requestId,
    ok: true,
    mediaId,
    page,
    folderTitle: parsed.folderTitle,
    hasMore: parsed.hasMore,
    items: parsed.items,
  });
}