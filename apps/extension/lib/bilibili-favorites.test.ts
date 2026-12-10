import { describe, expect, it } from "vitest";

import {
  favoriteApiError,
  parseFavoriteFolders,
  parseFavoriteVideos,
} from "./bilibili-favorites";

describe("parseFavoriteFolders", () => {
  it("解析正常文件夹并忽略坏数据", () => {
    const folders = parseFavoriteFolders({
      list: [
        { id: 123, title: " 学习 ", media_count: 8 },
        { id: "456", title: "动漫" },
        { id: null, title: "坏数据" },
        { id: 789, title: "  " },
        { id: 1011, title: "游戏", media_count: -3 },
        "not-a-record",
      ],
    });
    expect(folders).toEqual([
      { id: 123, title: "学习", mediaCount: 8 },
      { id: 456, title: "动漫", mediaCount: 0 },
      { id: 1011, title: "游戏", mediaCount: 0 },
    ]);
  });

  it("没有收藏夹时返回空数组", () => {
    expect(parseFavoriteFolders({ list: null })).toEqual([]);
    expect(parseFavoriteFolders(null)).toEqual([]);
  });
});

describe("parseFavoriteVideos", () => {
  it("解析视频、封面与 UP 主", () => {
    const page = parseFavoriteVideos({
      info: { title: "默认收藏夹" },
      has_more: true,
      medias: [
        {
          bvid: "BV1GJ411x7h7",
          title: "TCP 拥塞控制",
          cover: "//i0.hdslb.com/cover.jpg",
          duration: 754,
          upper: { name: "演示 UP" },
        },
        { bvid: "", title: "没有 BV" },
        { bvid: "BV1xx411c7XX", title: "" },
        { bvid: "BV1ab411c7CD", title: "没有 UP", duration: "61" },
      ],
    });
    expect(page.folderTitle).toBe("默认收藏夹");
    expect(page.hasMore).toBe(true);
    expect(page.items).toEqual([
      {
        bvid: "BV1GJ411x7h7",
        title: "TCP 拥塞控制",
        uploaderName: "演示 UP",
        durationSeconds: 754,
        coverUrl: "https://i0.hdslb.com/cover.jpg",
        url: "https://www.bilibili.com/video/BV1GJ411x7h7",
      },
      {
        bvid: "BV1ab411c7CD",
        title: "没有 UP",
        uploaderName: null,
        durationSeconds: 61,
        coverUrl: null,
        url: "https://www.bilibili.com/video/BV1ab411c7CD",
      },
    ]);
  });

  it("空收藏夹返回空列表", () => {
    expect(parseFavoriteVideos({ medias: null })).toEqual({
      items: [],
      hasMore: false,
      folderTitle: "",
    });
  });
});

describe("favoriteApiError", () => {
  it("未登录映射为 LOGIN_REQUIRED", () => {
    expect(favoriteApiError(-101, "账号未登录").code).toBe("LOGIN_REQUIRED");
  });

  it("其他错误带上接口原文", () => {
    const error = favoriteApiError(-400, "请求错误");
    expect(error.code).toBe("FAVORITES_UNAVAILABLE");
    expect(error.message).toContain("请求错误");
  });
});