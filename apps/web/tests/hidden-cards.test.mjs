import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  forgetHiddenCard,
  loadHiddenCards,
  rememberHiddenCard,
} from "../src/lib/hidden-cards.ts";

let originalWindow;
let data;

beforeEach(() => {
  originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  data = new Map();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => data.set(key, value),
        removeItem: (key) => data.delete(key),
      },
    },
  });
});

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    delete globalThis.window;
  }
});

test("切换账号后读不到上一账号的隐藏卡片，原账号仍可恢复", () => {
  rememberHiddenCard("alice", { cardId: "a1", videoId: "v1", title: "Alice 的笔记" });
  assert.deepEqual(loadHiddenCards("bob"), []);
  rememberHiddenCard("bob", { cardId: "b1", videoId: "v2", title: "Bob 的笔记" });
  assert.deepEqual(loadHiddenCards("alice").map((card) => card.title), ["Alice 的笔记"]);
  forgetHiddenCard("bob", "a1");
  assert.equal(loadHiddenCards("alice").length, 1);
  forgetHiddenCard("alice", "a1");
  assert.deepEqual(loadHiddenCards("alice"), []);
  assert.deepEqual(loadHiddenCards("bob").map((card) => card.cardId), ["b1"]);
});

test("无法确认归属的旧缓存不会转交给当前账号", () => {
  data.set("knowflow.hidden-cards.v1", JSON.stringify([
    { cardId: "old", videoId: "v1", title: "旧账号的私人标题", hiddenAt: "2026-12-01" },
  ]));
  assert.deepEqual(loadHiddenCards("bob"), []);
  assert.equal(data.has("knowflow.hidden-cards.v1"), false);
});

test("重复隐藏更新记录，未登录时不保存也不读取", () => {
  rememberHiddenCard("alice", { cardId: "a1", videoId: "v1", title: "原标题" });
  rememberHiddenCard("alice", { cardId: "a1", videoId: "v1", title: "改过的标题" });
  assert.deepEqual(loadHiddenCards("alice").map((card) => card.title), ["改过的标题"]);
  rememberHiddenCard("", { cardId: "anonymous", videoId: "v1", title: "不能保存" });
  assert.deepEqual(loadHiddenCards(""), []);
  assert.equal(data.size, 1);
});

test("浏览器禁止本地存储时页面仍可使用", () => {
  Object.defineProperty(window, "localStorage", {
    get() { throw new Error("Storage disabled"); },
  });
  assert.deepEqual(loadHiddenCards("alice"), []);
  assert.doesNotThrow(() => rememberHiddenCard("alice", {
    cardId: "a1", videoId: "v1", title: "例子",
  }));
  assert.doesNotThrow(() => forgetHiddenCard("alice", "a1"));
});
