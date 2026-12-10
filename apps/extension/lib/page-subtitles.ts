/**
 * 页面字幕读取桥（Content Script 侧）。
 *
 * 真正的网络请求在 MAIN world 的 `subtitle-bridge` 里完成：它用页面自己的
 * 登录态读 `x/player/v2`，不经过扩展令牌，也不新增扩展权限。
 * 这里只负责发消息、等结果、超时降级。
 */

export type PageSubtitleErrorCode =
  | "NO_STATE"
  | "LOGIN_REQUIRED"
  | "NO_SUBTITLE"
  | "EMPTY_SUBTITLE"
  | "FETCH_FAILED"
  | "TIMEOUT";

export interface PageSubtitleSegment {
  start: number;
  end: number;
  text: string;
}

export type PageSubtitleResult =
  | {
      ok: true;
      bvid: string;
      cid: string;
      part: string | null;
      lang: string;
      lanDoc: string;
      segments: PageSubtitleSegment[];
    }
  | { ok: false; code: PageSubtitleErrorCode; message: string };

const PANEL_SOURCE = "knowflow-panel";
const BRIDGE_SOURCE = "knowflow-bridge";
const RESULT_TYPE = "READ_SUBTITLES_RESULT";

export function readPageSubtitles(timeoutMs = 15000): Promise<PageSubtitleResult> {
  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    let timer = 0;

    const finish = (result: PageSubtitleResult): void => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(result);
    };

    const onMessage = (event: MessageEvent): void => {
      if (event.source !== window) {
        return;
      }
      const data = event.data as
        | { source?: string; type?: string; requestId?: string; ok?: boolean }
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
        const failure = data as unknown as { code?: string; message?: string };
        finish({
          ok: false,
          code: (failure.code as PageSubtitleErrorCode) ?? "FETCH_FAILED",
          message: failure.message ?? "读取字幕失败。",
        });
        return;
      }
      const success = data as unknown as {
        bvid?: string;
        cid?: string;
        part?: string | null;
        lang?: string;
        lanDoc?: string;
        segments?: PageSubtitleSegment[];
      };
      const segments = Array.isArray(success.segments) ? success.segments : [];
      if (segments.length === 0) {
        finish({ ok: false, code: "EMPTY_SUBTITLE", message: "这个视频的字幕是空的。" });
        return;
      }
      finish({
        ok: true,
        bvid: success.bvid ?? "",
        cid: success.cid ?? "",
        part: success.part ?? null,
        lang: success.lang ?? "unknown",
        lanDoc: success.lanDoc ?? "",
        segments,
      });
    };

    timer = window.setTimeout(() => {
      finish({ ok: false, code: "TIMEOUT", message: "读取字幕超时，可以重试或上传字幕。" });
    }, timeoutMs);

    window.addEventListener("message", onMessage);
    window.postMessage({ source: PANEL_SOURCE, type: "READ_SUBTITLES", requestId }, "*");
  });
}