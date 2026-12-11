import { describe, expect, it } from "vitest";

import { submitDraftAnalysis } from "./analysis-submission";
import type { ExtensionRequest, ExtensionResponse, SubtitleUploadPayload } from "./extension-auth";

const track: SubtitleUploadPayload = {
  sourceType: "uploaded_srt", trackHash: "a".repeat(64), fileName: "current.srt",
  pipelineVersion: "local-v1", quality: {}, segments: [],
};
const context = {
  platform: "bilibili" as const, platformVideoId: "BV1GJ411x7h7", partKey: "2",
  title: "当前分 P", originalUrl: "https://www.bilibili.com/video/BV1GJ411x7h7?p=2",
  pageVideoKey: "bilibili:BV1GJ411x7h7:2",
};

describe("当前字幕整理提交", () => {
  it("每次先保存当前草稿，提交明确的字幕轨与页面身份", async () => {
    const messages: ExtensionRequest[] = [];
    const send = async (message: ExtensionRequest): Promise<ExtensionResponse> => {
      messages.push(message);
      return message.type === "UPLOAD_SUBTITLE"
        ? { ok: true, data: { videoId: "existing-video", trackId: "new-track" } }
        : { ok: true, data: { jobId: "job" } };
    };
    const result = await submitDraftAnalysis({ context, track, idempotencyKey: "once" }, send, () => true);
    expect(result).toEqual({ videoId: "existing-video", jobId: "job" });
    expect(messages.map((message) => message.type)).toEqual(["UPLOAD_SUBTITLE", "START_ANALYSIS"]);
    expect(messages[1]).toMatchObject({
      videoId: "existing-video", trackId: "new-track", clientPageKey: context.pageVideoKey,
    });
  });

  it("保存时页面已切换，旧响应不会再启动分析", async () => {
    const messages: ExtensionRequest[] = [];
    let current = true;
    const result = await submitDraftAnalysis({ context, track, idempotencyKey: "once" }, async (message) => {
      messages.push(message);
      current = false;
      return { ok: true, data: { videoId: "old-video", trackId: "old-track" } };
    }, () => current);
    expect(result).toBeNull();
    expect(messages).toHaveLength(1);
  });

  it("字幕保存失败不会启动任务，也不会假装成功", async () => {
    await expect(submitDraftAnalysis({ context, track, idempotencyKey: "once" }, async () => ({
      ok: false, error: { code: "SUBTITLE_INVALID", message: "这份字幕不可用" },
    }), () => true)).rejects.toThrow("这份字幕不可用");
  });
});
