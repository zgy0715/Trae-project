import type { JobInfo, LearningResult } from "@knowflow/contracts";

import type { ExtensionRequest, ExtensionResponse } from "./extension-auth";

/**
 * 解析进度轮询。
 *
 * 单次网络/消息通道失败（nginx keep-alive 断开、Service Worker 重启等）不能直接终止等待，
 * 否则面板会停在最后一次进度上不动；连续失败多次才报错，成功后再统一读结果。
 */
export const POLL_INTERVAL_MS = 1500;
const MAX_ATTEMPTS = 120;
const MAX_CONSECUTIVE_FAILURES = 4;
const LEARNING_FETCH_ATTEMPTS = 4;
const LEARNING_RETRY_MS = 1200;

export interface AnalysisPollerDeps {
  send: (message: ExtensionRequest) => Promise<ExtensionResponse>;
  newRequestId: () => string;
  sleep: (ms: number) => Promise<void>;
  isCurrent: () => boolean;
  onJob: (job: JobInfo) => void;
}

export type AnalysisPollOutcome =
  | { status: "stale" }
  | { status: "learning"; learning: LearningResult }
  | { status: "failed"; code: string; message: string }
  | { status: "error"; message: string }
  | { status: "timeout" };

async function sendSafely(
  deps: AnalysisPollerDeps,
  message: ExtensionRequest,
): Promise<ExtensionResponse | null> {
  try {
    return await deps.send(message);
  } catch {
    // 通道瞬时失败交给重试计数处理，不把异常抛给界面。
    return null;
  }
}

async function fetchLearning(
  deps: AnalysisPollerDeps,
  videoId: string,
): Promise<AnalysisPollOutcome> {
  for (let attempt = 0; attempt < LEARNING_FETCH_ATTEMPTS; attempt += 1) {
    const response = await sendSafely(deps, {
      type: "GET_LEARNING",
      requestId: deps.newRequestId(),
      videoId,
    });
    if (!deps.isCurrent()) {
      return { status: "stale" };
    }
    if (response?.ok) {
      return { status: "learning", learning: response.data as LearningResult };
    }
    if (attempt < LEARNING_FETCH_ATTEMPTS - 1) {
      await deps.sleep(LEARNING_RETRY_MS);
      if (!deps.isCurrent()) {
        return { status: "stale" };
      }
    }
  }
  return {
    status: "error",
    message: "解析已经完成，但结果暂时没读回来。请重新打开面板，或到 Web 视频库查看。",
  };
}

export async function pollAnalysisJob(
  deps: AnalysisPollerDeps,
  jobId: string,
  videoId: string,
): Promise<AnalysisPollOutcome> {
  let consecutiveFailures = 0;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const response = await sendSafely(deps, {
      type: "GET_JOB",
      requestId: deps.newRequestId(),
      jobId,
    });
    if (!deps.isCurrent()) {
      return { status: "stale" };
    }
    if (!response || !response.ok) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        return {
          status: "error",
          message: response?.error?.message ?? "进度暂时没能读取，请稍后重新打开面板。",
        };
      }
      await deps.sleep(POLL_INTERVAL_MS);
      continue;
    }
    consecutiveFailures = 0;
    const job = response.data as JobInfo;
    deps.onJob(job);
    if (job.status === "succeeded") {
      return fetchLearning(deps, videoId);
    }
    if (job.status === "failed") {
      return {
        status: "failed",
        code: job.error?.code ?? "",
        message: job.error?.message ?? "",
      };
    }
    await deps.sleep(POLL_INTERVAL_MS);
  }
  return { status: "timeout" };
}
