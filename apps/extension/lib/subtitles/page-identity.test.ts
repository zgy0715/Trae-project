import { describe, expect, it } from "vitest";

import { resolvePageIdentity } from "./page-identity";

const PAGES = [
  { page: 1, cid: 101 },
  { page: 2, cid: 202 },
  { page: 3, cid: 303 },
];

describe("resolvePageIdentity", () => {
  it("URL 与页面状态一致时按 p 选当前分 P", () => {
    const result = resolvePageIdentity({
      urlBvid: "BV1GJ411x7h7",
      stateBvid: "BV1GJ411x7h7",
      urlPart: "2",
      statePart: 1,
      pages: PAGES,
      videoDataCid: 101,
    });
    expect(result).toEqual({
      ok: true,
      bvid: "BV1GJ411x7h7",
      cid: 202,
      part: 2,
    });
  });

  it("URL 没有 p 时用页面状态的分 P", () => {
    const result = resolvePageIdentity({
      urlBvid: "BV1GJ411x7h7",
      stateBvid: "BV1GJ411x7h7",
      urlPart: null,
      statePart: 2,
      pages: PAGES,
      videoDataCid: 101,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cid).toBe(202);
      expect(result.part).toBe(2);
    }
  });

  it("SPA 切换后 state 还是旧 BV：拒绝读取", () => {
    const result = resolvePageIdentity({
      urlBvid: "BV1NEW0000001",
      stateBvid: "BV1OLD0000001",
      urlPart: "1",
      statePart: 1,
      pages: PAGES,
      videoDataCid: 101,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("STALE_STATE");
    }
  });

  it("URL 的分 P 不在页面状态里：拒绝读取而不是猜第一 P", () => {
    const result = resolvePageIdentity({
      urlBvid: "BV1GJ411x7h7",
      stateBvid: "BV1GJ411x7h7",
      urlPart: "9",
      statePart: 1,
      pages: PAGES,
      videoDataCid: 101,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("STALE_STATE");
    }
  });

  it("没有分 P 列表时回退到 videoData.cid", () => {
    const result = resolvePageIdentity({
      urlBvid: "BV1GJ411x7h7",
      stateBvid: null,
      urlPart: null,
      statePart: undefined,
      pages: [],
      videoDataCid: 909,
    });
    expect(result).toEqual({
      ok: true,
      bvid: "BV1GJ411x7h7",
      cid: 909,
      part: null,
    });
  });

  it("没有 BV 或 CID 时返回 NO_STATE", () => {
    const result = resolvePageIdentity({
      urlBvid: null,
      stateBvid: null,
      urlPart: null,
      statePart: undefined,
      pages: [],
      videoDataCid: undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("NO_STATE");
    }
  });
});