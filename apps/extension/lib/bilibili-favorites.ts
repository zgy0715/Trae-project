/**
 * B 站收藏夹接口的最小解析层。
 *
 * 只读取用户自己的收藏夹元数据（标题、BV 号、UP 主、时长），不读取视频内容，
 * 也不下载、不批量抓字幕。接口返回的字段随时可能变化，这里全部按未知值防御。
 */

export interface FavoriteFolder {
  id: number;
  title: string;
  mediaCount: number;
}

export interface FavoriteVideo {
  bvid: string;
  title: string;
  uploaderName: string | null;
  durationSeconds: number | null;
  coverUrl: string | null;
  url: string;
}

export interface FavoriteVideoPage {
  items: FavoriteVideo[];
  hasMore: boolean;
  folderTitle: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeCover(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim() === "") {
    return null;
  }
  return raw.startsWith("//") ? `https:${raw}` : raw;
}

export function parseFavoriteFolders(data: unknown): FavoriteFolder[] {
  const list = isRecord(data) && Array.isArray(data.list) ? data.list : [];
  const folders: FavoriteFolder[] = [];
  for (const raw of list) {
    if (!isRecord(raw)) {
      continue;
    }
    const id = toNumber(raw.id);
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (id === null || !title) {
      continue;
    }
    folders.push({
      id,
      title,
      mediaCount: Math.max(0, toNumber(raw.media_count) ?? 0),
    });
  }
  return folders;
}

export function parseFavoriteVideos(data: unknown): FavoriteVideoPage {
  const medias = isRecord(data) && Array.isArray(data.medias) ? data.medias : [];
  const items: FavoriteVideo[] = [];
  for (const raw of medias) {
    if (!isRecord(raw)) {
      continue;
    }
    const bvid = typeof raw.bvid === "string" ? raw.bvid.trim() : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!bvid || !title) {
      continue;
    }
    const upper = isRecord(raw.upper) ? raw.upper : null;
    const uploaderName =
      upper && typeof upper.name === "string" && upper.name.trim() !== ""
        ? upper.name.trim()
        : null;
    items.push({
      bvid,
      title,
      uploaderName,
      durationSeconds: toNumber(raw.duration),
      coverUrl: normalizeCover(raw.cover),
      url: `https://www.bilibili.com/video/${bvid}`,
    });
  }
  const info = isRecord(data) && isRecord(data.info) ? data.info : null;
  return {
    items,
    hasMore: isRecord(data) && data.has_more === true,
    folderTitle: info && typeof info.title === "string" ? info.title : "",
  };
}

/** 收藏夹接口常见错误：-101 未登录；其余统一按接口不可用处理。 */
export function favoriteApiError(
  code: unknown,
  message?: unknown,
): { code: string; message: string } {
  if (code === -101) {
    return {
      code: "LOGIN_REQUIRED",
      message: "登录 B 站后才能读取自己的收藏夹。",
    };
  }
  const detail =
    typeof message === "string" && message.trim() !== "" ? `：${message.trim()}` : "";
  return {
    code: "FAVORITES_UNAVAILABLE",
    message: `收藏夹接口暂时不可用${detail}`,
  };
}