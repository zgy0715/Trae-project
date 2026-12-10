/**
 * 从 B 站页面状态解析当前视频身份（纯函数，可在 node 下测试）。
 *
 * 关键约束：SPA 切换后 `__INITIAL_STATE__` 可能还是上一页的，
 * 所以 URL 里的 BV 永远优先；与 URL 不一致时拒绝读取，宁可报错也不串字幕。
 */

export interface SubtitlePageLike {
  cid?: number;
  page?: number;
}

export interface PageIdentityInput {
  urlBvid: string | null;
  stateBvid: string | null;
  urlPart: string | null;
  statePart: number | undefined;
  pages: SubtitlePageLike[];
  videoDataCid: number | undefined;
}

export type PageIdentity =
  | { ok: true; bvid: string; cid: number; part: number | null }
  | { ok: false; code: "NO_STATE" | "STALE_STATE"; message: string };

export function resolvePageIdentity(input: PageIdentityInput): PageIdentity {
  const { urlBvid, stateBvid, urlPart, statePart, pages, videoDataCid } = input;

  if (stateBvid && urlBvid && stateBvid !== urlBvid) {
    return {
      ok: false,
      code: "STALE_STATE",
      message: "页面已经切换，刷新后再读取字幕。",
    };
  }

  const bvid = urlBvid ?? stateBvid;
  const urlPartNumber =
    urlPart && /^\d+$/.test(urlPart) ? Number(urlPart) : undefined;
  const requestedPart =
    urlPartNumber ??
    (typeof statePart === "number" && Number.isFinite(statePart)
      ? statePart
      : undefined);

  const page = requestedPart
    ? pages.find((item) => item.page === requestedPart)
    : pages[0];
  const cid =
    page?.cid ?? (pages.length === 0 ? videoDataCid : undefined);

  if (!bvid || cid === undefined) {
    if (pages.length > 0 && requestedPart) {
      return {
        ok: false,
        code: "STALE_STATE",
        message: "分 P 信息还没更新，刷新页面后再读取。",
      };
    }
    return {
      ok: false,
      code: "NO_STATE",
      message: "页面还没有视频身份，等页面加载完再试。",
    };
  }

  return {
    ok: true,
    bvid,
    cid,
    part: requestedPart ?? null,
  };
}