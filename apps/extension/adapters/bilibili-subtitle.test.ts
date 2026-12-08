import { describe, expect, it } from "vitest";

import {
  detectSubtitleAvailability,
  fetchBilibiliSubtitleList,
  isElementVisible,
  listBilibiliSubtitles,
  type BilibiliSubtitleListResponse,
} from "./bilibili-subtitle";

/** 用最少结构模拟 ParentNode，避免引入 DOM 环境。 */
function fakeRoot(found: Record<string, object>): ParentNode {
  return {
    querySelector: (selector: string) => found[selector] ?? null,
  } as unknown as ParentNode;
}

const ENTRY = ".bpx-player-ctrl-subtitle";
const PANEL = ".bpx-player-subtitle-panel";

describe("detectSubtitleAvailability", () => {
  it("没有字幕入口时如实报告不可用", () => {
    const result = detectSubtitleAvailability(fakeRoot({}));
    expect(result.entryVisible).toBe(false);
    expect(result.panelVisible).toBe(false);
    expect(result.reason).toBe("button_not_found");
    expect(result.message).toContain("SRT/VTT");
  });

  it("有入口、面板未打开时提示先开启字幕", () => {
    const result = detectSubtitleAvailability(fakeRoot({ [ENTRY]: {} }));
    expect(result.entryVisible).toBe(true);
    expect(result.panelVisible).toBe(false);
    expect(result.reason).toBe("button_found_panel_closed");
  });

  it("入口与面板都在时报告已打开", () => {
    const result = detectSubtitleAvailability(
      fakeRoot({ [ENTRY]: {}, [PANEL]: {} }),
    );
    expect(result.entryVisible).toBe(true);
    expect(result.panelVisible).toBe(true);
    expect(result.reason).toBe("button_found_panel_open");
  });
});

describe("listBilibiliSubtitles", () => {
  it("只返回带 url 的条目", () => {
    const response: BilibiliSubtitleListResponse = {
      code: 0,
      message: "0",
      data: {
        subtitle: {
          subtitles: [
            { id: 1, label: "中文", language: "zh-CN", url: "https://x/1.json" },
            { id: 2, label: "英文", language: "en-US" },
          ],
        },
      },
    };
    const items = listBilibiliSubtitles(response);
    expect(items).toHaveLength(1);
    expect(items[0]?.language).toBe("zh-CN");
  });

  it("非 0 状态码或缺少 data 时返回空数组", () => {
    expect(listBilibiliSubtitles({ code: -404, message: "not found" })).toEqual([]);
    expect(listBilibiliSubtitles({ code: 0, message: "0" })).toEqual([]);
  });
});

describe("fetchBilibiliSubtitleList", () => {
  it("CID 获取未完成前返回 null，不伪造字幕", async () => {
    expect(await fetchBilibiliSubtitleList("BV1xx411c7XX", "123")).toBeNull();
  });
});

describe("isElementVisible", () => {
  function fakeEl(attrs: Record<string, string>, style: Record<string, string> = {}) {
    return {
      hasAttribute: (name: string) => name in attrs,
      getAttribute: (name: string) => attrs[name] ?? null,
      style,
      ownerDocument: undefined,
    } as unknown as Element;
  }

  it("null 元素不可见", () => {
    expect(isElementVisible(null)).toBe(false);
  });

  it("hidden 属性或 aria-hidden=true 视为不可见", () => {
    expect(isElementVisible(fakeEl({ hidden: "" }))).toBe(false);
    expect(isElementVisible(fakeEl({ "aria-hidden": "true" }))).toBe(false);
  });

  it("内联 display:none / visibility:hidden / opacity:0 不可见", () => {
    expect(isElementVisible(fakeEl({}, { display: "none" }))).toBe(false);
    expect(isElementVisible(fakeEl({}, { visibility: "hidden" }))).toBe(false);
    expect(isElementVisible(fakeEl({}, { opacity: "0" }))).toBe(false);
  });

  it("没有隐藏标记时可见", () => {
    expect(isElementVisible(fakeEl({}))).toBe(true);
  });
});

describe("detectSubtitleAvailability 可见性", () => {
  function rootWith(entry: object | null, panel: object | null): ParentNode {
    return {
      querySelector: (selector: string) =>
        selector === ENTRY ? entry : selector === PANEL ? panel : null,
    } as unknown as ParentNode;
  }

  it("面板在 DOM 里但被隐藏时不应报告已打开", () => {
    const hiddenPanel = {
      hasAttribute: () => false,
      getAttribute: () => null,
      style: { display: "none" },
      ownerDocument: undefined,
    };
    const result = detectSubtitleAvailability(rootWith({}, hiddenPanel));
    expect(result.panelVisible).toBe(false);
    expect(result.reason).toBe("button_found_panel_closed");
    expect(result.message).toContain("隐藏");
  });
});
