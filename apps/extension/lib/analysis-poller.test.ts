import { describe, expect, it } from "vitest";

import type { JobInfo, LearningResult } from "@knowflow/contracts";

import {
  POLL_INTERVAL_MS,
  pollAnalysisJob,
  type AnalysisPollOutcome,
} from "./analysis-poller";
import type { ExtensionRequest, ExtensionResponse } from "./extension-auth";

function job(status: JobInfo["status"], progress: number | null = null): JobInfo {
  return {
    id: "job-1",
    job_type: "analysis",
    status,
    stage: status === "processing" ? "cards" : null,
    progress,
    attempts: 1,
    max_attempts: 3,
    error: null,
    queue_diagnosis: null,
    result: null,
    created_at: "2026-12-16T00:00:00Z",
    started_at: "2026-12-16T00:00:00Z",
    finished_at: null,
  };
}

const learning = { video_id: "video-1" } as unknown as LearningResult;
type Step = ExtensionResponse | "throw";

function scripted(
  steps: Step[],
  options: { current?: () => boolean } = {},
) {
  const sent: ExtensionRequest["type"][] = [];
  const sleeps: number[] = [];
  const jobs: JobInfo[] = [];
  let index = 0;
  const deps = {
    send: async (message: ExtensionRequest): Promise<ExtensionResponse> => {
      sent.push(message.type);
      const step = steps[Math.min(index, steps.length - 1)] as Step;
      index += 1;
      if (step === "throw") {
        throw new Error("Could not establish connection. Receiving end does not exist.");
      }
      return step;
    },
    newRequestId: () => `req-${index}`,
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
    isCurrent: options.current ?? (() => true),
    onJob: (data: JobInfo) => jobs.push(data),
  };
  return { deps, sent, sleeps, jobs };
}

describe("解析进度轮询", () => {
  it("单次通道异常或失败响应不会终止等待，最终仍能拿到解析结果", async () => {
    const { deps, sent, sleeps, jobs } = scripted([
      "throw",
      { ok: false, error: { code: "INTERNAL_ERROR", message: "Failed to fetch" } },
      { ok: true, data: job("processing", 0.85) },
      { ok: true, data: job("succeeded") },
      { ok: true, data: learning },
    ]);

    const outcome = await pollAnalysisJob(deps, "job-1", "video-1");

    expect(outcome).toEqual({ status: "learning", learning } satisfies AnalysisPollOutcome);
    expect(jobs.map((item) => item.status)).toEqual(["processing", "succeeded"]);
    expect(sent).toEqual(["GET_JOB", "GET_JOB", "GET_JOB", "GET_JOB", "GET_LEARNING"]);
    expect(sleeps).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  });

  it("连续失败达到上限才报错并停止轮询", async () => {
    const { deps, sent, sleeps } = scripted([
      { ok: false, error: { code: "INTERNAL_ERROR", message: "进度暂时没能读取" } },
    ]);

    const outcome = await pollAnalysisJob(deps, "job-1", "video-1");

    expect(outcome).toEqual({ status: "error", message: "进度暂时没能读取" });
    expect(sent).toEqual(["GET_JOB", "GET_JOB", "GET_JOB", "GET_JOB"]);
    expect(sleeps).toEqual([POLL_INTERVAL_MS, POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  });

  it("页面身份变化后立即停下，不把旧页面结果回填", async () => {
    let current = true;
    const jobs: JobInfo[] = [];
    const outcome = await pollAnalysisJob(
      {
        send: async () => {
          current = false;
          return { ok: true, data: job("processing", 0.85) };
        },
        newRequestId: () => "req",
        sleep: async () => {},
        isCurrent: () => current,
        onJob: (data) => jobs.push(data),
      },
      "job-1",
      "video-1",
    );

    expect(outcome).toEqual({ status: "stale" });
    expect(jobs).toEqual([]);
  });

  it("任务失败时返回错误码与信息，不再读取结果", async () => {
    const { deps, sent } = scripted([
      {
        ok: true,
        data: { ...job("failed"), error: { code: "LLM_TIMEOUT", message: "模型响应超时" } },
      },
    ]);

    const outcome = await pollAnalysisJob(deps, "job-1", "video-1");

    expect(outcome).toEqual({ status: "failed", code: "LLM_TIMEOUT", message: "模型响应超时" });
    expect(sent).toEqual(["GET_JOB"]);
  });

  it("任务成功后读取结果失败会自动重试", async () => {
    const { deps, sent, sleeps } = scripted([
      { ok: true, data: job("succeeded") },
      { ok: false, error: { code: "INTERNAL_ERROR", message: "Failed to fetch" } },
      { ok: true, data: learning },
    ]);

    const outcome = await pollAnalysisJob(deps, "job-1", "video-1");

    expect(outcome).toEqual({ status: "learning", learning });
    expect(sent).toEqual(["GET_JOB", "GET_LEARNING", "GET_LEARNING"]);
    expect(sleeps).toEqual([1200]);
  });

  it("任务成功但结果始终读不回来时给出明确提示", async () => {
    const { deps, sent } = scripted([
      { ok: true, data: job("succeeded") },
      { ok: false, error: { code: "INTERNAL_ERROR", message: "Failed to fetch" } },
    ]);

    const outcome = await pollAnalysisJob(deps, "job-1", "video-1");

    expect(outcome).toEqual({
      status: "error",
      message: "解析已经完成，但结果暂时没读回来。请重新打开面板，或到 Web 视频库查看。",
    });
    expect(sent).toEqual(["GET_JOB", "GET_LEARNING", "GET_LEARNING", "GET_LEARNING", "GET_LEARNING"]);
  });

  it("长时间没有终态时按超时结束", async () => {
    const { deps, sleeps } = scripted([{ ok: true, data: job("processing", 0.85) }]);

    const outcome = await pollAnalysisJob(deps, "job-1", "video-1");

    expect(outcome).toEqual({ status: "timeout" });
    expect(sleeps).toHaveLength(120);
  });
});
