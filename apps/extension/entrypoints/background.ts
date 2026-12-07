import type { ExtensionInfo } from "@knowflow/contracts";

const PHASE = "2026-12-08-skeleton";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * MV3 Background（最小实现）。
 *
 * 阶段 1 只提供扩展信息查询，证明消息通道可用；API 调用、令牌与任务轮询在后续阶段接入。
 * 不保存任何密钥或令牌。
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
