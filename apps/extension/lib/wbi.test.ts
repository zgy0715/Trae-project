import { describe, expect, it } from "vitest";

import { md5Hex, mixinKey, signWbiQuery } from "./wbi";

describe("md5Hex", () => {
  it("匹配标准测试向量", () => {
    expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5Hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(md5Hex("The quick brown fox jumps over the lazy dog")).toBe(
      "9e107d9d372bb6826bd81d3542a419d6",
    );
  });

  it("支持中文与长文本", () => {
    expect(md5Hex("中文")).toHaveLength(32);
    expect(md5Hex("a".repeat(1000))).toHaveLength(32);
  });
});

describe("mixinKey", () => {
  it("按官方重排表生成 32 位 mixin key", () => {
    expect(
      mixinKey(
        "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
        "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png",
      ),
    ).toBe("ea1db124af3c7062474693fa704f4ff8");
  });

  it("缺少 key 时返回 null", () => {
    expect(mixinKey(null, "https://x/abc.png")).toBeNull();
    expect(mixinKey("https://x/abc.png", "")).toBeNull();
  });
});

describe("signWbiQuery", () => {
  it("排序、过滤并生成 w_rid", () => {
    const query = signWbiQuery(
      { cid: 235890180, aid: 70156862 },
      "ea1db124af3c7062474693fa704f4ff8",
      1796899342,
    );
    expect(query).toBe(
      "aid=70156862&cid=235890180&wts=1796899342&w_rid=007c7ce91db4d9d18b4d28cb99d6296b",
    );
  });

  it("特殊字符按 WBI 规则过滤", () => {
    const query = signWbiQuery(
      { keyword: "a!'()*b", page: 1 },
      "ea1db124af3c7062474693fa704f4ff8",
      1700000000,
    );
    // encodeURIComponent 不编码 !'()*，WBI 要求把它们直接删掉。
    expect(query).toContain("keyword=ab&");
    expect(query).toContain("w_rid=");
  });
});