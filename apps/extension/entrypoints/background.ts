import type { ExtensionInfo } from "@knowflow/contracts";

import {
  clearAuth,
  createVideo,
  ExtensionApiError,
  fetchJob,
  fetchLearning,
  findVideoState,
  loadAuth,
  pairExtension,
  publicAuth,
  startAnalysis,
  uploadTranscript,
  type ExtensionRequest,
  type ExtensionResponse,
} from "../lib/extension-auth";

const PHASE = "2026-12-09-task-b";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function ok(data: unknown): ExtensionResponse {
  return { ok: true, data };
}

function fail(error: unknown): ExtensionResponse {
  if (error instanceof ExtensionApiError) {
    return { ok: false, error: { code: error.code, message: error.message } };
  }
  return {
    ok: false,
    error: {
      code: "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : "扩展请求失败。",
    },
  };
}

function notPaired(): ExtensionResponse {
  return {
    ok: false,
    error: {
      code: "NOT_PAIRED",
      message: "扩展尚未配对，请先在 Web 生成配对码并在面板完成配对。",
    },
  };
}

async function handleRequest(message: ExtensionRequest): Promise<ExtensionResponse> {
  switch (message.type) {
    case "GET_AUTH_STATUS": {
      return ok(publicAuth(await loadAuth()));
    }
    case "PAIR_EXTENSION": {
      const auth = await pairExtension(
        message.apiBaseUrl,
        message.code,
        message.clientName,
        message.extensionVersion,
      );
      return ok(publicAuth(auth));
    }
    case "DISCONNECT_EXTENSION": {
      await clearAuth();
      return ok({ connected: false });
    }
    case "UPLOAD_SUBTITLE": {
      const auth = await loadAuth();
      if (!auth) {
        return {
          ok: false,
          error: {
            code: "NOT_PAIRED",
            message: "扩展尚未配对，请先在 Web 生成配对码并在面板完成配对。",
          },
        };
      }
      try {
        const video = await createVideo(auth, message.context);
        const track = await uploadTranscript(auth, video.videoId, message.track);
        return ok({
          videoId: video.videoId,
          videoIsNew: video.isNew,
          trackId: track.trackId,
          segmentCount: track.segmentCount,
          trackIsNew: track.isNew,
        });
      } catch (error) {
        // D-14：令牌被撤销后本地不能继续显示“已配对”。
        if (error instanceof ExtensionApiError && error.status === 401) {
          await clearAuth();
        }
        throw error;
      }
    }
    case "START_ANALYSIS": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      return ok(await startAnalysis(auth, message.videoId, message.idempotencyKey));
    }
    case "GET_JOB": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      return ok(await fetchJob(auth, message.jobId));
    }
    case "GET_LEARNING": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      return ok(await fetchLearning(auth, message.videoId));
    }
    case "GET_VIDEO_STATE": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      return ok(await findVideoState(auth, message.videoKey));
    }
    default:
      return {
        ok: false,
        error: { code: "UNKNOWN_MESSAGE", message: "未知扩展消息。" },
      };
  }
}
/**
 * MV3 Background：唯一持有扩展令牌并调用 FastAPI 的地方。
 * Content Script 只发送页面上下文/字幕草稿，不接触令牌。
 */
export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!isRecord(message) || typeof message.type !== "string") {
      return false;
    }

    if (message.type === "GET_EXTENSION_INFO") {
      const info: ExtensionInfo = {
        version: browser.runtime.getManifest().version,
        phase: PHASE,
      };
      sendResponse({ data: info, requestId: message.requestId ?? null });
      return false;
    }

    void handleRequest(message as ExtensionRequest)
      .then(sendResponse)
      .catch((error: unknown) => sendResponse(fail(error)));
    return true;
  });
});
