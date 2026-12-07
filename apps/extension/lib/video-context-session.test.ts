import { describe, expect, it } from "vitest";

import { createBilibiliAdapter } from "../adapters/bilibili";
import type { PageObservation } from "../adapters/types";
import { VideoContextSession } from "./video-context-session";

const VIDEO_A = "https://www.bilibili.com/video/BV1GJ411x7h7";
const VIDEO_B = "https://www.bilibili.com/video/BV1xx411c7XX";

function observation(overrides: Partial<PageObservation> = {}): PageObservation {
  return {
    href: VIDEO_A,
    documentTitle: "计算机网络 第2讲_哔哩哔哩_bilibili",
    playerState: "ready",
    ...overrides,
  };
}

function createSession(): VideoContextSession {
  return new VideoContextSession(createBilibiliAdapter());
}

describe("视频上下文会话与 SPA 状态", () => {
  it("初始未识别时禁止提交分析", () => {
    const session = createSession();
    const guard = session.canSubmitAnalysis();

    expect(guard.allowed).toBe(false);
    expect(session.generation).toBe(0);
    expect(session.currentContext).toBeNull();
  });

  it("首次识别成功生成第一代上下文", () => {
    const session = createSession();
    const transition = session.applyObservation(observation());

    expect(transition.changed).toBe(true);
    expect(transition.invalidated).toBe(false);
    expect(transition.generation).toBe(1);
    expect(session.currentContext?.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:1");
    expect(session.canSubmitAnalysis().allowed).toBe(true);
  });

  it("同一身份重复观测不增加代次、不清空草稿", () => {
    const session = createSession();
    session.applyObservation(observation());
    session.setSubtitleDraft("字幕草稿");
    session.setPendingSeek(42);

    const transition = session.applyObservation(observation());

    expect(transition.changed).toBe(false);
    expect(transition.invalidated).toBe(false);
    expect(session.generation).toBe(1);
    expect(session.subtitleDraftValue).toBe("字幕草稿");
    expect(session.pendingSeekValue).toBe(42);
  });

  it("标题异步更新时保留草稿，但 UI 能收到变化", () => {
    const session = createSession();
    session.applyObservation(observation({ headingTitle: "" }));
    session.setSubtitleDraft("字幕草稿");

    const transition = session.applyObservation(
      observation({ headingTitle: "第2讲 拥塞控制" }),
    );

    expect(transition.changed).toBe(true);
    expect(transition.generation).toBe(1);
    expect(session.currentContext?.title).toBe("第2讲 拥塞控制");
    expect(session.subtitleDraftValue).toBe("字幕草稿");
  });

  it("从视频 A 切到 B 后旧状态失效并清空草稿", () => {
    const session = createSession();
    session.applyObservation(observation());
    session.setSubtitleDraft("A 的字幕");
    session.setPendingSeek(30);

    const transition = session.applyObservation(observation({ href: VIDEO_B }));

    expect(transition.invalidated).toBe(true);
    expect(transition.clearedSubtitleDraft).toBe(true);
    expect(transition.clearedPendingSeek).toBe(true);
    expect(session.generation).toBe(2);
    expect(session.currentContext?.pageVideoKey).toBe("bilibili:BV1xx411c7XX:1");
    expect(session.subtitleDraftValue).toBeNull();
    expect(session.pendingSeekValue).toBeNull();
    expect(session.canSubmitAnalysis().allowed).toBe(true);
  });

  it("同一 BV 切换分 P 视为不同视频对象", () => {
    const session = createSession();
    session.applyObservation(observation({ href: `${VIDEO_A}?p=1` }));
    session.setPendingSeek(12);

    const transition = session.applyObservation(
      observation({ href: `${VIDEO_A}?p=2` }),
    );

    expect(transition.invalidated).toBe(true);
    expect(session.currentContext?.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:2");
    expect(session.pendingSeekValue).toBeNull();
  });

  it("离开视频页后上下文失效且禁止提交", () => {
    const session = createSession();
    session.applyObservation(observation());

    const transition = session.applyObservation(
      observation({ href: "https://www.bilibili.com/bangumi/play/ep123456" }),
    );

    expect(transition.invalidated).toBe(true);
    expect(session.currentContext).toBeNull();
    expect(session.generation).toBe(2);
    const guard = session.canSubmitAnalysis();
    expect(guard.allowed).toBe(false);
  });

  it("标题未就绪时即使身份 ready 也禁止提交", () => {
    const session = createSession();
    const transition = session.applyObservation(
      observation({ documentTitle: "哔哩哔哩 (゜-゜)つロ 干杯~-bilibili" }),
    );

    expect(transition.resolution.status).toBe("ready");
    const guard = session.canSubmitAnalysis();
    expect(guard.allowed).toBe(false);
    if (guard.allowed) return;
    expect(guard.reason).toBe("title_pending");
  });

  it("身份不完整时禁止提交并说明原因", () => {
    const session = createSession();
    const transition = session.applyObservation(
      observation({ href: `${VIDEO_A}?p=abc` }),
    );

    expect(transition.resolution.status).toBe("identity_incomplete");
    const guard = session.canSubmitAnalysis();
    expect(guard.allowed).toBe(false);
    if (guard.allowed) return;
    expect(guard.reason).toBe("identity_incomplete");
  });

  it("切换视频后旧的异步结果被丢弃，新结果被接受", () => {
    const session = createSession();
    session.applyObservation(observation());
    const oldToken = session.captureAsyncToken();

    session.applyObservation(observation({ href: VIDEO_B }));
    const newToken = session.captureAsyncToken();

    expect(session.isAsyncResultCurrent(oldToken)).toBe(false);
    expect(session.isAsyncResultCurrent(newToken)).toBe(true);
  });

  it("离开后回到同一视频，离开前的异步结果仍然失效", () => {
    const session = createSession();
    session.applyObservation(observation());
    const beforeLeave = session.captureAsyncToken();

    session.applyObservation(
      observation({ href: "https://www.bilibili.com/bangumi/play/ep123456" }),
    );
    session.applyObservation(observation());

    expect(session.currentContext?.pageVideoKey).toBe("bilibili:BV1GJ411x7h7:1");
    expect(session.isAsyncResultCurrent(beforeLeave)).toBe(false);
  });

  it("同一视频仅查询参数变化不触发状态重置", () => {
    const session = createSession();
    session.applyObservation(observation({ href: `${VIDEO_A}?p=2&spm_id_from=333.1` }));
    session.setSubtitleDraft("草稿");

    const transition = session.applyObservation(
      observation({ href: `${VIDEO_A}?spm_id_from=333.2&p=2` }),
    );

    expect(transition.changed).toBe(false);
    expect(transition.invalidated).toBe(false);
    expect(session.generation).toBe(1);
    expect(session.subtitleDraftValue).toBe("草稿");
  });

  it("不支持页面会清空上下文并阻止提交", () => {
    const session = createSession();
    session.applyObservation(
      observation({ href: "https://www.youtube.com/watch?v=abc" }),
    );

    expect(session.currentContext).toBeNull();
    const guard = session.canSubmitAnalysis();
    expect(guard.allowed).toBe(false);
    if (guard.allowed) return;
    expect(guard.reason).toBe("platform_unsupported");
  });
});
