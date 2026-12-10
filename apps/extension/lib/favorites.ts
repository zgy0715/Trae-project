/**
 * 收藏夹读取桥（Content Script 侧）。
 *
 * 真正的请求在 MAIN world 的 `subtitle-bridge` 里用页面登录态完成，
 * 不经过扩展令牌，也不新增扩展权限。这里只负责发消息、等结果、超时降级。
 */

import type { FavoriteFolder, FavoriteVideo } from "./bilibili-favorites";

export type FavoritesErrorCode =
  | "LOGIN_REQUIRED"
  | "FAVORITES_UNAVAILABLE"
  | "FETCH_FAILED"
  | "TIMEOUT";

export type FavoritesResult =
  | { ok: true; kind: "folders"; folders: FavoriteFolder[] }
  | {
      ok: true;
      kind: "videos";
      mediaId: number;
      page: number;
      folderTitle: string;
      hasMore: boolean;
      items: FavoriteVideo[];
    }
  | { ok: false; code: FavoritesErrorCode; message: string };

const PANEL_SOURCE = "knowflow-panel";
const BRIDGE_SOURCE = "knowflow-bridge";
const RESULT_TYPE = "FETCH_FAVORITES_RESULT";

export function requestFavorites(
  options: { mediaId?: number; page?: number } = {},
  timeoutMs = 15000,
): Promise<FavoritesResult> {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    let timer = 0;

    const finish = (result: FavoritesResult): void => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(result);
    };

    const onMessage = (event: MessageEvent): void => {
      if (event.source !== window) {
        return;
      }
      const data = event.data as
        | {
            source?: string;
            type?: string;
            requestId?: string;
            ok?: boolean;
            code?: string;
            message?: string;
            folders?: FavoriteFolder[];
            items?: FavoriteVideo[];
            mediaId?: number;
            page?: number;
            folderTitle?: string;
            hasMore?: boolean;
          }
        | null;
      if (
        !data ||
        data.source !== BRIDGE_SOURCE ||
        data.type !== RESULT_TYPE ||
        data.requestId !== requestId
      ) {
        return;
      }
      if (!data.ok) {
        finish({
          ok: false,
          code: (data.code as FavoritesErrorCode) ?? "FETCH_FAILED",
          message: data.message ?? "读取收藏夹失败。",
        });
        return;
      }
      if (Array.isArray(data.folders)) {
        finish({ ok: true, kind: "folders", folders: data.folders });
        return;
      }
      finish({
        ok: true,
        kind: "videos",
        mediaId: data.mediaId ?? 0,
        page: data.page ?? 1,
        folderTitle: data.folderTitle ?? "",
        hasMore: data.hasMore === true,
        items: Array.isArray(data.items) ? data.items : [],
      });
    };

    timer = window.setTimeout(() => {
      finish({ ok: false, code: "TIMEOUT", message: "读取收藏夹超时，请刷新页面重试。" });
    }, timeoutMs);

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        source: PANEL_SOURCE,
        type: "FETCH_FAVORITES",
        requestId,
        mediaId: options.mediaId ?? null,
        page: options.page ?? 1,
      },
      "*",
    );
  });
}