import { describe, expect, it } from "vitest";

import { buildPageTrack } from "./page-track";

describe("buildPageTrack", () => {
  it("映射页面片段并标记 page_visible 来源", async () => {
    const track = await buildPageTrack({
      lang: "ai-zh",
      lanDoc: "中文",
      segments: [
        { start: 0.04, end: 3.4822, text: "  大家好  欢迎来到本期课程  " },
        { start: 4, end: 8, text: "第二段字幕" },
      ],
    });

    expect(track.sourceType).toBe("page_visible");
    expect(track.segments).toHaveLength(2);
    expect(track.segments[0]?.normalizedText).toBe("大家好 欢迎来到本期课程");
    expect(track.quality.status).toBe("usable");
    expect(track.quality.sourceType).toBe("page_visible");
    expect(track.quality.earliestStartSeconds).toBe(0.04);
    expect(track.quality.latestEndSeconds).toBe(8);
    expect(track.quality.informativeCharCount).toBeGreaterThan(0);
    expect(track.trackHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("相同内容得到相同哈希", async () => {
    const input = {
      lang: "ai-zh",
      lanDoc: "中文",
      segments: [{ start: 0, end: 1, text: "同一段字幕" }],
    };
    const first = await buildPageTrack(input);
    const second = await buildPageTrack(input);
    expect(first.trackHash).toBe(second.trackHash);
  });
});
