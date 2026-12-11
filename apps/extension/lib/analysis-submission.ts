import type {
  ExtensionRequest, ExtensionResponse, PageContextPayload, SubtitleUploadPayload,
} from "./extension-auth";

interface Submission {
  context: PageContextPayload;
  track: SubtitleUploadPayload;
  idempotencyKey: string;
}

/** 保存当前草稿并绑定返回的轨道，页面切换后停止旧提交。 */
export async function submitDraftAnalysis(
  input: Submission,
  send: (message: ExtensionRequest) => Promise<ExtensionResponse>,
  isCurrent: () => boolean,
): Promise<{ videoId: string; jobId: string } | null> {
  if (!isCurrent()) return null;
  const uploaded = await send({ type: "UPLOAD_SUBTITLE", requestId: crypto.randomUUID(),
    context: input.context, track: input.track });
  if (!isCurrent()) return null;
  if (!uploaded.ok) throw new Error(uploaded.error?.message ?? "字幕未能保存，请重试。");
  const { videoId, trackId } = uploaded.data as { videoId: string; trackId: string };
  if (!videoId || !trackId) throw new Error("字幕保存结果不完整，请重试。");
  const started = await send({ type: "START_ANALYSIS", requestId: crypto.randomUUID(),
    videoId, trackId, clientPageKey: input.context.pageVideoKey, idempotencyKey: input.idempotencyKey });
  if (!isCurrent()) return null;
  if (!started.ok) throw new Error(started.error?.message ?? "暂时无法开始整理，请重试。");
  const { jobId } = started.data as { jobId: string };
  if (!jobId) throw new Error("任务创建结果不完整，请重试。");
  return { videoId, jobId };
}
