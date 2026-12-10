import { afterEach, describe, expect, it, vi } from "vitest";

import { readPageSubtitles } from "./page-subtitles";

type Listener = (event: MessageEvent) => void;

/** 用假 window 模拟 MAIN world 桥的异步回复。 */
function installFakeWindow(
  reply: (requestId: string) => Record<string, unknown> | null,
) {
  const listeners = new Set<Listener>();
  const fake = {
    addEventListener: (_type: string, listener: Listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: Listener) => {
      listeners.delete(listener);
    },
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id),
    postMessage: (data: Record<string, unknown>) => {
      const payload = reply(String(data.requestId ?? ""));
      if (!payload) {
        return;
      }
      setTimeout(() => {
        const event = {
          source: fake,
          data: {
            source: "knowflow-bridge",
            type: "READ_SUBTITLES_RESULT",
            requestId: data.requestId,
            ...payload,
          },
        } as unknown as MessageEvent;
        listeners.forEach((listener) => listener(event));
      }, 0);
    },
  };
  vi.stubGlobal("window", fake);
  return fake;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readPageSubtitles", () => {
  it("收到页面桥的成功结果", async () => {
    installFakeWindow(() => ({
      ok: true,
      lang: "ai-zh",
      lanDoc: "中文",
      segments: [{ start: 0, end: 1, text: "a" }],
    }));

    const result = await readPageSubtitles(1000);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.lang).toBe("ai-zh");
      expect(result.segments).toHaveLength(1);
    }
  });

  it("把桥的错误码透传给面板", async () => {
    installFakeWindow(() => ({
      ok: false,
      code: "LOGIN_REQUIRED",
      message: "登录 B 站后才能读取这个视频的字幕。",
    }));

    const result = await readPageSubtitles(1000);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("LOGIN_REQUIRED");
      expect(result.message).toContain("登录");
    }
  });

  it("桥不回复时超时降级", async () => {
    installFakeWindow(() => null);
    const result = await readPageSubtitles(20);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("TIMEOUT");
    }
  });
});