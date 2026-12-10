import { describe, expect, it, vi } from "vitest";

import { SubtitleDraftController } from "./draft-controller";
import type {
  SubtitleDraftState,
  DraftIdentity,
} from "./draft-controller";
import type {
  SubtitleFileLike,
  SubtitleParseResult,
  SubtitleQualityReport,
  SubtitleTrack,
} from "./types";

const IDENTITY: DraftIdentity = {
  generation: 1,
  pageVideoKey: "bilibili:BV1GJ411x7h7:1",
};

function makeFile(name: string): SubtitleFileLike {
  return {
    name,
    size: 10,
    arrayBuffer: async () => new ArrayBuffer(10),
  };
}

function makeTrack(hash: string): SubtitleTrack {
  const quality: SubtitleQualityReport = {
    status: "usable",
    sourceType: "uploaded_srt",
    trackHash: hash,
    totalBlocks: 1,
    syntacticallyValidCueCount: 1,
    validSegmentCount: 1,
    isolatedInvalidCount: 0,
    uninformativeCueCount: 0,
    duplicateAdjacentCount: 0,
    overlapCount: 0,
    shortCueCount: 0,
    informativeCharCount: 20,
    informativeCueRatio: 1,
    earliestStartSeconds: 0,
    latestEndSeconds: 1,
    issues: [],
  };
  return {
    sourceType: "uploaded_srt",
    trackHash: hash,
    segments: [
      {
        segmentId: `local:${hash}:0`,
        segmentIndex: 0,
        sourceBlockIndex: 0,
        startSeconds: 0,
        endSeconds: 1,
        rawText: "测试字幕内容足够长，用于单元测试。",
        normalizedText: "测试字幕内容足够长，用于单元测试。",
      },
    ],
    quality,
  };
}

interface Deferred {
  promise: Promise<SubtitleParseResult>;
  resolve: (result: SubtitleParseResult) => void;
}

function deferred(): Deferred {
  let resolve!: (result: SubtitleParseResult) => void;
  const promise = new Promise<SubtitleParseResult>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

function success(hash: string): SubtitleParseResult {
  return { ok: true, track: makeTrack(hash) };
}

function failure(code = "SUBTITLE_DECODE_FAILED"): SubtitleParseResult {
  return {
    ok: false,
    error: { code: code as never, message: "模拟解析失败" },
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function latestState(states: SubtitleDraftState[]): SubtitleDraftState {
  const state = states.at(-1);
  if (!state) {
    throw new Error("没有收到草稿状态");
  }
  return state;
}

describe("SubtitleDraftController 同页 last-request-wins", () => {
  it("A 先选、B 后选，B 先完成、A 后完成时只保留 B", async () => {
    const a = deferred();
    const b = deferred();
    const parseFile = vi.fn((file: SubtitleFileLike) =>
      file.name === "A.srt" ? a.promise : b.promise,
    );
    const controller = new SubtitleDraftController(parseFile, () => IDENTITY);
    const states: SubtitleDraftState[] = [];
    controller.subscribe((state) => states.push(state));

    void controller.selectFile(makeFile("A.srt"), IDENTITY);
    void controller.selectFile(makeFile("B.srt"), IDENTITY);

    b.resolve(success("hash-b"));
    await flush();
    expect(latestState(states).status).toBe("ready");
    expect((latestState(states) as { track: SubtitleTrack }).track.trackHash).toBe(
      "hash-b",
    );

    a.resolve(success("hash-a"));
    await flush();
    expect(latestState(states).status).toBe("ready");
    expect((latestState(states) as { track: SubtitleTrack }).track.trackHash).toBe(
      "hash-b",
    );
  });

  it("B 失败后，A 的迟到成功不能把失败覆盖成成功", async () => {
    const a = deferred();
    const b = deferred();
    const parseFile = vi.fn((file: SubtitleFileLike) =>
      file.name === "A.srt" ? a.promise : b.promise,
    );
    const controller = new SubtitleDraftController(parseFile, () => IDENTITY);
    const states: SubtitleDraftState[] = [];
    controller.subscribe((state) => states.push(state));

    void controller.selectFile(makeFile("A.srt"), IDENTITY);
    void controller.selectFile(makeFile("B.srt"), IDENTITY);

    b.resolve(failure());
    await flush();
    expect(latestState(states).status).toBe("error");

    a.resolve(success("hash-a"));
    await flush();
    expect(latestState(states).status).toBe("error");
  });

  it("选择新文件立即清空旧草稿，失败后不恢复旧轨", async () => {
    const a = deferred();
    const b = deferred();
    const parseFile = vi.fn((file: SubtitleFileLike) =>
      file.name === "A.srt" ? a.promise : b.promise,
    );
    const controller = new SubtitleDraftController(parseFile, () => IDENTITY);
    const states: SubtitleDraftState[] = [];
    controller.subscribe((state) => states.push(state));

    void controller.selectFile(makeFile("A.srt"), IDENTITY);
    a.resolve(success("hash-a"));
    await flush();
    expect(latestState(states).status).toBe("ready");

    void controller.selectFile(makeFile("B.srt"), IDENTITY);
    expect(latestState(states).status).toBe("parsing");

    b.resolve(failure());
    await flush();
    expect(latestState(states).status).toBe("error");
  });

  it("invalidate 后迟到的解析结果被丢弃", async () => {
    const a = deferred();
    const controller = new SubtitleDraftController(() => a.promise, () => IDENTITY);
    const states: SubtitleDraftState[] = [];
    controller.subscribe((state) => states.push(state));

    void controller.selectFile(makeFile("A.srt"), IDENTITY);
    controller.invalidate();
    a.resolve(success("hash-a"));
    await flush();

    expect(latestState(states).status).toBe("idle");
    expect(controller.getState().status).toBe("idle");
  });

  it("页面身份变化后丢弃旧结果", async () => {
    const a = deferred();
    let identity: DraftIdentity | null = IDENTITY;
    const controller = new SubtitleDraftController(() => a.promise, () => identity);
    const states: SubtitleDraftState[] = [];
    controller.subscribe((state) => states.push(state));

    void controller.selectFile(makeFile("A.srt"), IDENTITY);
    identity = { generation: 2, pageVideoKey: "bilibili:BV1xx411c7XX:1" };
    a.resolve(success("hash-a"));
    await flush();

    expect(latestState(states).status).toBe("idle");
  });

  it("相同 trackHash 再次选择时提示重复但仍单轨替换", async () => {
    const parseFile = vi
      .fn()
      .mockResolvedValueOnce(success("same-hash"))
      .mockResolvedValueOnce(success("same-hash"));
    const controller = new SubtitleDraftController(parseFile, () => IDENTITY);

    await controller.selectFile(makeFile("A.srt"), IDENTITY);
    expect(controller.getState()).toMatchObject({ status: "ready", duplicate: false });

    await controller.selectFile(makeFile("A-again.srt"), IDENTITY);
    expect(controller.getState()).toMatchObject({ status: "ready", duplicate: true });
    const ready = controller.getState();
    if (ready.status === "ready") {
      expect(ready.track.segments).toHaveLength(1);
    }
  });

  it("不同 trackHash 不提示重复", async () => {
    const parseFile = vi
      .fn()
      .mockResolvedValueOnce(success("hash-a"))
      .mockResolvedValueOnce(success("hash-b"));
    const controller = new SubtitleDraftController(parseFile, () => IDENTITY);

    await controller.selectFile(makeFile("A.srt"), IDENTITY);
    await controller.selectFile(makeFile("B.srt"), IDENTITY);

    expect(controller.getState()).toMatchObject({ status: "ready", duplicate: false });
  });

  it("没有视频身份时结构化拒绝加载", async () => {
    const controller = new SubtitleDraftController(vi.fn(), () => null);
    await controller.selectFile(makeFile("A.srt"), null);

    expect(controller.getState()).toMatchObject({
      status: "error",
      error: { code: "VIDEO_CONTEXT_MISMATCH" },
    });
  });
});

describe("SubtitleDraftController.acceptTrack", () => {
  it("接受页面轨道，重复读取标记为 duplicate", () => {
    const controller = new SubtitleDraftController(vi.fn(), () => IDENTITY);
    const track = makeTrack("p".repeat(64));

    expect(controller.acceptTrack(track, "page-subtitle-ai-zh.json", IDENTITY)).toBe(true);
    const first = controller.getState();
    expect(first.status).toBe("ready");
    if (first.status === "ready") {
      expect(first.track).toBe(track);
      expect(first.fileName).toBe("page-subtitle-ai-zh.json");
      expect(first.duplicate).toBe(false);
    }

    expect(controller.acceptTrack(track, "page-subtitle-ai-zh.json", IDENTITY)).toBe(true);
    const second = controller.getState();
    expect(second.status).toBe("ready");
    if (second.status === "ready") {
      expect(second.duplicate).toBe(true);
    }
  });

  it("没有页面身份时返回可读错误", () => {
    const controller = new SubtitleDraftController(vi.fn(), () => null);
    expect(
      controller.acceptTrack(makeTrack("q".repeat(64)), "page.json", null),
    ).toBe(false);
    const state = controller.getState();
    expect(state.status).toBe("error");
    if (state.status === "error") {
      expect(state.error.code).toBe("VIDEO_CONTEXT_MISMATCH");
    }
  });
});
