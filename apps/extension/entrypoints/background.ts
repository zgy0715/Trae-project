import type { ExtensionInfo } from "@knowflow/contracts";

const PHASE = "2026-12-09-phase2-local";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * MV3 Background（最小实现）。
 *
 * 阶段 2 仍只提供扩展信息查询；字幕解析与 seek 都在 Content Script 本地完成。
 * 不保存任何密钥或令牌，不接入 API。
 */
export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!isRecord(message)) {
      return false;
    }

    if (message.type === "GET_EXTENSION_INFO") {
      const info: ExtensionInfo = {
        version: browser.runtime.getManifest().version,
        phase: PHASE,
      };
      sendResponse({ data: info, requestId: message.requestId ?? null });
    }

    return false;
  });
});
