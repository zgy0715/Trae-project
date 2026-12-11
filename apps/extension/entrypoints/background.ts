import type { ExtensionInfo } from "@knowflow/contracts";

import {
  addVideoToKnowledgeBase,
  askVideoQuestion,
  clearAuth,
  createVideo,
  createKnowledgeBase,
  ExtensionApiError,
  fetchJob,
  fetchKnowledgeBases,
  fetchLearning,
  importVideos,
  findVideoState,
  loadAuth,
  pairExtension,
  publicAuth,
  reportProgress,
  startAnalysis,
  uploadTranscript,
  type ExtensionRequest,
  type ExtensionResponse,
  type StoredAuth,
} from "../lib/extension-auth";

const PHASE = "2026-12-10-progress";

// 进度每 15 秒上报一次；已建档的视频缓存 5 分钟，未建档的 60 秒后再查，
// 避免为了找 video_id 反复请求视频列表。
const videoLookup = new Map<string, { videoId: string | null; checkedAt: number }>();
const LOOKUP_FOUND_TTL_MS = 5 * 60_000;
const LOOKUP_MISSING_TTL_MS = 60_000;

async function resolveTrackedVideo(auth: StoredAuth, videoKey: string): Promise<string | null> {
  const cached = videoLookup.get(videoKey);
  const now = Date.now();
  if (cached) {
    const ttl = cached.videoId ? LOOKUP_FOUND_TTL_MS : LOOKUP_MISSING_TTL_MS;
    if (now - cached.checkedAt < ttl) {
      return cached.videoId;
    }
  }
  const state = await findVideoState(auth, videoKey);
  videoLookup.set(videoKey, { videoId: state.videoId, checkedAt: now });
  return state.videoId;
}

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
        videoLookup.set(message.context.pageVideoKey, {
          videoId: video.videoId,
          checkedAt: Date.now(),
        });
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
      return ok(await startAnalysis(auth, message.videoId, message.idempotencyKey,
        message.trackId, message.clientPageKey));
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
    case "REPORT_PROGRESS": {
      const auth = await loadAuth();
      if (!auth) {
        return ok({ saved: false, reason: "NOT_PAIRED" });
      }
      const videoId = await resolveTrackedVideo(auth, message.videoKey);
      if (!videoId) {
        // 没建档的视频不为了记进度而新建档案。
        return ok({ saved: false, reason: "VIDEO_NOT_TRACKED" });
      }
      try {
        const saved = await reportProgress(
          auth,
          videoId,
          message.positionSeconds,
          message.durationSeconds,
        );
        return ok({ saved: true, positionSeconds: saved.position_seconds });
      } catch (error) {
        if (error instanceof ExtensionApiError && error.status === 401) {
          await clearAuth();
        }
        throw error;
      }
    }
    case "CREATE_KB": {
      const auth = await loadAuth();
      if (!auth) return notPaired();
      return ok(await createKnowledgeBase(auth, message.name));
    }
    case "GET_KNOWLEDGE_BASES": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      return ok(await fetchKnowledgeBases(auth));
    }
    case "ASK_VIDEO_QA": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      try {
        return ok(
          await askVideoQuestion(
            auth,
            message.videoId,
            message.question,
            message.threadId,
          ),
        );
      } catch (error) {
        if (error instanceof ExtensionApiError && error.status === 401) {
          await clearAuth();
        }
        throw error;
      }
    }
    case "ADD_TO_KB": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      try {
        return ok(
          await addVideoToKnowledgeBase(auth, message.kbId, message.videoId),
        );
      } catch (error) {
        if (error instanceof ExtensionApiError && error.status === 401) {
          await clearAuth();
        }
        throw error;
      }
    }
    case "IMPORT_FAVORITES": {
      const auth = await loadAuth();
      if (!auth) {
        return notPaired();
      }
      try {
        return ok(await importVideos(auth, message.kbId, message.videos));
      } catch (error) {
        if (error instanceof ExtensionApiError && error.status === 401) {
          await clearAuth();
        }
        throw error;
      }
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
